/** @jest-environment node */
/// <reference types="node" />
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  RunSession,
  buildRouteFromRecording,
  computeDistanceProfile,
  computeRunProfile,
  detectClimbs,
  makeRoute,
  raceResult,
  simulateRun,
  toEvents,
  twoHills,
} from '@/core';

import {
  GhostInUseError,
  addGhost,
  appendEvents,
  completeRun,
  createActiveRun,
  createRouteFromRun,
  deleteGhost,
  deleteRoute,
  getAnywhereReference,
  getGhost,
  getRoute,
  getRun,
  getRunEvents,
  getRunProfile,
  listFriends,
  listGhosts,
  listRoutes,
  listRuns,
  placeGhost,
  renameFriend,
  replaceBaseline,
  routeGain,
  setReferenceRun,
  type PersistedRunConfig,
  type RouteRecord,
  type SqlDb,
} from '..';
import { additionFor, ghostText, parsedGhost } from '../testing/ghost-fixtures';
import { openNodeDb } from '../testing/node-sqlite';

const T0 = 1_800_000_000_000;
const DAY = 86_400_000;
const NOW = T0 + 30 * DAY;
const SHAPE = makeRoute('loop', { length: 1500, elevation: twoHills(1500) });
/** Sam's ghost: his run of your loop, sent with his own recording of it as "Canal Path". */
const SAM_TEXT = ghostText({ shape: SHAPE, startMs: T0 + 2 * DAY, seed: 31, speed: 3.6 });
const sam = parsedGhost(SAM_TEXT, NOW);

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
let db: SqlDb;
let mine: RouteRecord;

/** Your recording of the loop, saved as a route. */
async function ownRoute(name: string, recId: string, seed: number): Promise<RouteRecord> {
  const events = toEvents(simulateRun(SHAPE, { speed: () => 3, startMs: T0, seed }).fixes);
  await createActiveRun(db, { id: recId, startedAt: T0, config: RECORD });
  await appendEvents(db, recId, events);
  await completeRun(db, recId, RunSession.replay({ mode: 'record' }, events).summary());
  const built = buildRouteFromRecording(events);
  return createRouteFromRun(db, { name, runId: recId, geometry: built.geometry, climbs: built.climbs, profileSummary: built.summary });
}

/** Rows in every table an import writes to. */
async function counts(target: SqlDb = db) {
  const n = async (table: string) => (await target.getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`))!.n;
  return { runs: await n('runs'), fixes: await n('run_fixes'), markers: await n('run_markers'), friends: await n('friends'), routes: await n('routes') };
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ghostpace-ghosts-'));
  db = await openNodeDb(join(dir, 'test.db'));
  mine = await ownRoute('Riverside', 'rec', 1);
});

afterEach(async () => {
  await db.closeAsync();
  rmSync(dir, { recursive: true, force: true });
});

describe('adding a ghost', () => {
  it('stores a home row and a placement on each route it fits, as friend rows', async () => {
    const add = additionFor(sam, [mine]);
    expect(add.placements).toHaveLength(1);
    expect(await addGhost(db, add, NOW)).toEqual({ ghostId: 'sam-run-1', newRouteId: null });
    const [friend] = await listFriends(db);
    expect(friend).toMatchObject({ name: 'Sam', sentKey: 'sam', createdAt: NOW });
    const rows = await listRuns(db, { friends: 'only' });
    expect(rows).toHaveLength(2);
    const home = rows.find((r) => r.routeId === null)!;
    const placement = rows.find((r) => r.routeId === mine.id)!;
    const shared = {
      mode: 'record',
      status: 'completed',
      source: 'friend',
      startedAt: sam.ghost.run.startedAt,
      isSample: false,
      effort: null,
      note: null,
      friendId: friend.id,
      ghostId: 'sam-run-1',
    };
    const config = { ...RECORD, autoPause: false, ghost: { routeName: 'Canal Path', addedAt: NOW } };
    expect(home).toEqual({
      ...shared,
      id: home.id,
      routeId: null,
      endedAt: add.home.endedAt,
      config,
      summary: add.home,
      finishSec: null,
      distance: add.home.distance,
    });
    expect(placement).toEqual({
      ...shared,
      id: placement.id,
      routeId: mine.id,
      endedAt: add.placements[0].summary.endedAt,
      config: { ...config, routeId: mine.id },
      summary: add.placements[0].summary,
      finishSec: add.placements[0].finishSec,
      distance: add.placements[0].summary.distance,
    });
    expect(await getRunEvents(db, home.id)).toEqual(sam.ghost.run.events);
    expect(await getRunEvents(db, placement.id)).toEqual(sam.ghost.run.events);
    // the same-route race reads the placement's profile; a friend row itself has no race result
    expect(await getRunProfile(db, placement.id)).toEqual(add.placements[0].summary.route!.profile);
    expect(raceResult(placement)).toBeNull();
    expect(raceResult(home)).toBeNull();
  });

  it('marks a simulated ghost’s rows as simulated, and sample ones as sample', async () => {
    const sim = parsedGhost(ghostText({ shape: SHAPE, startMs: T0 + 3 * DAY, seed: 32, id: 'sim-1', simulated: true }), NOW);
    await addGhost(db, additionFor(sim, [mine], { isSample: true }), NOW);
    const rows = await listRuns(db, { friends: 'only' });
    expect(rows.map((r) => [r.source, r.config.source, r.isSample])).toEqual([
      ['friend', 'simulated', true],
      ['friend', 'simulated', true],
    ]);
    expect((await getGhost(db, 'sim-1'))?.simulated).toBe(true);
  });

  it('adding a ghost twice adds nothing', async () => {
    await addGhost(db, additionFor(sam, [mine], { addRoute: true }), NOW);
    const before = await counts();
    expect(await addGhost(db, additionFor(parsedGhost(SAM_TEXT, NOW), [mine], { addRoute: true }), NOW + DAY)).toEqual({
      ghostId: 'sam-run-1',
      newRouteId: (await listRoutes(db)).find((r) => r.fromFriend)!.id,
    });
    expect(await counts()).toEqual(before);
    expect((await getGhost(db, 'sam-run-1'))?.addedAt).toBe(NOW);
  });

  it('a different run under the id of a ghost already here adds nothing to it', async () => {
    await addGhost(db, additionFor(sam, []), NOW);
    const before = await counts();
    // Alex, who has Sam's file too, sends his own run under Sam's ghost id: it would race as Sam's
    const alex = parsedGhost(ghostText({ shape: SHAPE, startMs: T0 + 3 * DAY, seed: 41, speed: 4.4, sender: 'Alex' }), NOW);
    expect(alex.ghost.run.id).toBe(sam.ghost.run.id);
    await expect(addGhost(db, additionFor(alex, [mine]), NOW + DAY)).rejects.toThrow('This ghost is damaged and can’t be opened.');
    expect(await counts()).toEqual(before);
    expect((await getGhost(db, 'sam-run-1'))?.placements).toEqual([]);
  });

  it('a later race button adds one placement', async () => {
    await addGhost(db, additionFor(sam, []), NOW);
    expect((await getGhost(db, 'sam-run-1'))?.placements).toEqual([]);
    const before = await counts();
    await addGhost(db, additionFor(sam, [mine]), NOW + DAY);
    const after = await counts();
    expect(after.runs).toBe(before.runs + 1);
    expect(after.friends).toBe(before.friends);
    expect(after.fixes).toBe(before.fixes + sam.ghost.run.events.filter((e) => e.type === 'fix').length);
    expect((await getGhost(db, 'sam-run-1'))?.placements.map((p) => p.routeId)).toEqual([mine.id]);
  });

  it('placeGhost puts a ghost on a route recorded since, once', async () => {
    await addGhost(db, additionFor(sam, [mine]), NOW);
    const later = await ownRoute('Riverside again', 'rec-2', 2);
    const fit = additionFor(sam, [later]).placements[0];
    const before = await counts();
    const runId = await placeGhost(db, 'sam-run-1', later.id, fit.summary, fit.finishSec);
    expect((await counts()).runs).toBe(before.runs + 1);
    expect(await getRun(db, runId)).toMatchObject({ routeId: later.id, source: 'friend', ghostId: 'sam-run-1', finishSec: fit.finishSec, summary: fit.summary });
    expect(await getRunEvents(db, runId)).toEqual(sam.ghost.run.events);
    expect(await placeGhost(db, 'sam-run-1', later.id, fit.summary, fit.finishSec)).toBe(runId);
    expect((await counts()).runs).toBe(before.runs + 1);
    expect((await getGhost(db, 'sam-run-1'))?.placements.map((p) => p.routeId).sort()).toEqual([mine.id, later.id].sort());
  });

  it('Add as a Route makes a route whose baseline and reference are the placement, with recomputed climbs', async () => {
    // a file whose climbs say something else: they're recomputed from its checked points
    const forged = JSON.parse(SAM_TEXT);
    forged.route.climbs = [{ startD: 10, endD: 20, gain: 999, avgGrade: 0.5, maxGrade: 0.9 }];
    const p = parsedGhost(JSON.stringify(forged), NOW);
    const { newRouteId } = await addGhost(db, additionFor(p, [], { addRoute: true }), NOW);
    const route = (await getRoute(db, newRouteId!))!;
    const geometry = p.ghost.route!.geometry;
    expect(route).toMatchObject({
      name: 'Canal Path',
      createdAt: NOW,
      geometry,
      climbs: detectClimbs(geometry.points),
      elevationGain: routeGain(geometry),
      target: null,
      comparisonMode: 'both',
      isSample: false,
    });
    expect(route.climbs).not.toEqual(forged.route.climbs);
    expect(route.referenceRunId).toBe(route.baselineRunId);
    expect(await getRun(db, route.baselineRunId)).toMatchObject({ routeId: newRouteId, source: 'friend', ghostId: 'sam-run-1', finishSec: p.ownFit!.finishSec });
    expect(await getRunProfile(db, route.referenceRunId)).toEqual(p.ownFit!.profile);
    expect((await listRoutes(db)).find((r) => r.id === newRouteId)).toMatchObject({ fromFriend: 'Sam', runCount: 0, friendGhosts: 1, bestSec: null });
  });

  it('a forced failure inside addGhost leaves nothing', async () => {
    const before = await counts();
    let runInserts = 0;
    const failing: SqlDb = {
      ...db,
      runAsync: (sql, params) =>
        sql.startsWith('INSERT INTO runs (') && ++runInserts === 2 ? Promise.reject(new Error('disk full')) : db.runAsync(sql, params),
    };
    await expect(addGhost(failing, additionFor(sam, [mine], { addRoute: true }), NOW)).rejects.toThrow('disk full');
    expect(runInserts).toBe(2);
    expect(await counts()).toEqual(before);
    // and the next try adds it all
    await addGhost(db, additionFor(sam, [mine], { addRoute: true }), NOW);
    expect((await counts()).runs).toBe(before.runs + 3);
  });
});

describe('listing ghosts', () => {
  it('gives each ghost with its friend, its route name, its Anywhere race and its placements', async () => {
    await addGhost(db, additionFor(sam, [mine]), NOW);
    const home = (await listRuns(db, { friends: 'only', routeId: null }))[0];
    const placement = (await listRuns(db, { friends: 'only', routeId: mine.id }))[0];
    const [friend] = await listFriends(db);
    const item = {
      ghostId: 'sam-run-1',
      homeRunId: home.id,
      friendId: friend.id,
      friendName: 'Sam',
      startedAt: sam.ghost.run.startedAt,
      addedAt: NOW,
      distance: home.distance,
      // his time on his own route, which the home row was measured on
      timeSec: sam.ownFit!.finishSec,
      simulated: false,
      isSample: false,
      routeName: 'Canal Path',
      // the race is Sam's route, start to finish
      anywhere: { distance: sam.ghost.route!.geometry.length, finishSec: sam.ownFit!.finishSec },
      placements: [{ routeId: mine.id, runId: placement.id, finishSec: placement.finishSec }],
    };
    expect(item.anywhere.distance).toBeCloseTo(sam.ownFit!.profile.d.at(-1)!, 6);
    item.anywhere.distance = sam.ownFit!.profile.d.at(-1)!;
    expect(await listGhosts(db)).toEqual([item]);
    expect(await getGhost(db, 'sam-run-1')).toEqual(item);
    expect(await listGhosts(db, { routeId: mine.id })).toEqual([item]);
    expect(await listGhosts(db, { friendId: friend.id })).toEqual([item]);
    expect(await listGhosts(db, { routeId: 'elsewhere' })).toEqual([]);
    expect(await listGhosts(db, { friendId: 'someone' })).toEqual([]);
    expect(await getGhost(db, 'nope')).toBeNull();
    await renameFriend(db, friend.id, 'Samuel');
    expect((await getGhost(db, 'sam-run-1'))?.friendName).toBe('Samuel');
  });

  it('a ghost shorter than 400 m can’t be raced Anywhere; a routeless one races its whole run', async () => {
    const short = parsedGhost(ghostText({ shape: makeRoute('loop', { length: 300 }), startMs: T0 + 4 * DAY, seed: 33, id: 'short', routeName: null }), NOW);
    const long = parsedGhost(ghostText({ shape: SHAPE, startMs: T0 + 5 * DAY, seed: 34, id: 'routeless', routeName: null }), NOW);
    await addGhost(db, additionFor(short, []), NOW);
    await addGhost(db, additionFor(long, []), NOW);
    expect((await getGhost(db, 'short'))?.anywhere).toBeNull();
    const whole = computeDistanceProfile(long.ghost.run.events, { autoPause: false })!;
    expect((await getGhost(db, 'routeless'))).toMatchObject({ routeName: null, anywhere: { distance: whole.d.at(-1), finishSec: whole.t.at(-1) } });
    // with no route, his time is the whole run's
    const home = (await listRuns(db, { friends: 'only', routeId: null })).find((r) => r.ghostId === 'routeless')!;
    expect((await getGhost(db, 'routeless'))?.timeSec).toBe(home.summary!.runSec);
    expect(await getAnywhereReference(db, 'routeless')).toEqual(whole);
    expect((await listGhosts(db)).map((g) => g.ghostId)).toEqual(['routeless', 'short']);
  });

  it('getAnywhereReference ends at Sam’s route finish when the file’s route fitted', async () => {
    await addGhost(db, additionFor(sam, []), NOW);
    const profile = (await getAnywhereReference(db, 'sam-run-1'))!;
    expect(profile).toEqual(sam.ownFit!.profile);
    expect(profile.t.at(-1)).toBe(sam.ownFit!.finishSec);
    // it ends where his route does
    expect(profile.d.at(-1)!).toBeCloseTo(sam.ghost.route!.geometry.length, 6);
    expect(await getAnywhereReference(db, 'nope')).toBeNull();
  });
});

describe('deleting', () => {
  it('deleting a route keeps the home row', async () => {
    await addGhost(db, additionFor(sam, [mine]), NOW);
    await deleteRoute(db, mine.id);
    const ghost = await getGhost(db, 'sam-run-1');
    expect(ghost?.placements).toEqual([]);
    expect(await listRuns(db, { friends: 'only' })).toHaveLength(1);
    expect(await getAnywhereReference(db, 'sam-run-1')).toEqual(sam.ownFit!.profile);
  });

  it('Delete Ghost removes all its rows and events, and keeps the friend', async () => {
    await addGhost(db, additionFor(sam, [mine]), NOW);
    const ids = (await listRuns(db, { friends: 'only' })).map((r) => r.id);
    await deleteGhost(db, 'sam-run-1', null);
    expect(await listRuns(db, { friends: 'only' })).toEqual([]);
    for (const id of ids) expect(await getRunEvents(db, id)).toEqual([]);
    expect(await getGhost(db, 'sam-run-1')).toBeNull();
    expect(await listFriends(db)).toHaveLength(1);
    // your own runs are untouched
    expect(await listRuns(db)).toHaveLength(1);
  });

  it('Delete Ghost is refused while it is a route’s baseline or reference, or during a run against it', async () => {
    const { newRouteId } = await addGhost(db, additionFor(sam, [mine], { addRoute: true }), NOW);
    const refused = deleteGhost(db, 'sam-run-1', null);
    await expect(refused).rejects.toThrow(GhostInUseError);
    await expect(refused).rejects.toThrow('Sam’s ghost is the original run of Canal Path. Make one of your runs its baseline, or delete the route, first.');
    await expect(refused).rejects.toMatchObject({ title: 'Can’t Delete This Ghost' });
    await deleteRoute(db, newRouteId!);

    // a route of yours raced against it as its reference (setReferenceRun refuses this, an old backup might not)
    const placement = (await getGhost(db, 'sam-run-1'))!.placements[0].runId;
    await db.runAsync('UPDATE routes SET reference_run_id = ? WHERE id = ?', [placement, mine.id]);
    await expect(deleteGhost(db, 'sam-run-1', null)).rejects.toThrow(/Sam’s ghost is the original run of Riverside/);
    await db.runAsync('UPDATE routes SET reference_run_id = baseline_run_id WHERE id = ?', [mine.id]);

    // during a run against it: the run says so, and so does a stored active run (one not yet recovered)
    await expect(deleteGhost(db, 'sam-run-1', 'sam-run-1')).rejects.toThrow('Finish your run first.');
    const friend = (await listFriends(db))[0];
    await createActiveRun(db, {
      id: 'racing',
      startedAt: NOW,
      config: { ...RECORD, mode: 'distance', referenceRunId: 'x', opponent: 'friend', friend: { ghostId: 'sam-run-1', friendId: friend.id, name: 'Sam', finishSec: 500, distance: 1500, simulated: false } },
    });
    await expect(deleteGhost(db, 'sam-run-1', null)).rejects.toThrow('Finish your run first.');
    expect(await listRuns(db, { friends: 'only' })).toHaveLength(2);
    await db.runAsync("DELETE FROM runs WHERE id = 'racing'");
    // another ghost's run doesn't hold it
    await deleteGhost(db, 'sam-run-1', 'another-ghost');
    expect(await listRuns(db, { friends: 'only' })).toEqual([]);
  });

  it('your races keep config.friend after the ghost is deleted', async () => {
    await addGhost(db, additionFor(sam, [mine]), NOW);
    const ghost = (await getGhost(db, 'sam-run-1'))!;
    const placement = (await getRun(db, ghost.placements[0].runId))!;
    const friend = { ghostId: 'sam-run-1', friendId: ghost.friendId, name: 'Sam', finishSec: placement.finishSec!, distance: mine.geometry.length, simulated: false };
    const events = toEvents(simulateRun(SHAPE, { speed: () => 3.3, startMs: NOW, seed: 9 }).fixes);
    const config: PersistedRunConfig = { ...RECORD, mode: 'route', routeId: mine.id, referenceRunId: placement.id, opponent: 'friend', friend };
    await createActiveRun(db, { id: 'vs-sam', startedAt: NOW, config });
    await appendEvents(db, 'vs-sam', events);
    await completeRun(db, 'vs-sam', computeRunProfile(mine.geometry, mine.climbs, placement.summary!.route!.profile, events), mine.id);
    await deleteGhost(db, 'sam-run-1', null);
    const race = (await getRun(db, 'vs-sam'))!;
    expect(race.config.friend).toEqual(friend);
    expect(raceResult(race)).not.toBeNull();
  });

  it('your own runs are still refused as a friend’s, and a ghost route takes your run as baseline', async () => {
    const { newRouteId } = await addGhost(db, additionFor(sam, [], { addRoute: true }), NOW);
    const placement = (await getRoute(db, newRouteId!))!.baselineRunId;
    await expect(setReferenceRun(db, newRouteId!, placement)).rejects.toThrow('Only your own runs can be a reference.');
    await expect(replaceBaseline(db, newRouteId!, placement)).rejects.toThrow('Only your own runs can be the baseline.');
  });
});
