/** @jest-environment node */
/// <reference types="node" />
import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  RunSession,
  buildRouteFromRecording,
  computeRunProfile,
  fitGhostToRoute,
  makeRoute,
  raceResult,
  raceTally,
  simulateRun,
  toEvents,
  type SessionEvent,
  type TimeProfile,
} from '@/core';
import { countedRuns as activityRuns } from '@/features/runs/activity';
import { ghostRecordFor, lastRace } from '@/features/runs/race';
import { recordsFor, recordsSetByRun } from '@/features/runs/records';
import { routeGpx } from '@/services/export';
import { countedRuns } from '@/state/counted-runs';
import { opponentRunId } from '@/state/opponent';

import {
  appendEvents,
  completeRun,
  copyRun,
  createActiveRun,
  createRouteFromRun,
  deleteRun,
  getRoute,
  getRun,
  getUnsavedRecordingId,
  insertRouteRecord,
  insertRunRecord,
  isFriendRace,
  isFriendRun,
  listRoutes,
  listRuns,
  replaceBaseline,
  routeGain,
  setReferenceRun,
  type PersistedRunConfig,
  type RouteRecord,
  type RunRecord,
  type SqlDb,
} from '..';
import { openNodeDb } from '../testing/node-sqlite';

jest.mock('expo-file-system', () => ({ File: class {}, Paths: {} }));
jest.mock('expo-sharing', () => ({ shareAsync: jest.fn() }));

/**
 * The spec's section 6 regression test: a friend's ghost is a home row (no route) and one placement row
 * per route, stored in `runs` with source 'friend'. Put them beside your own runs (each kind: sample and
 * not, sent from GPS and simulated), faster and newer than any of yours so a leak shows, and check that no
 * list, query or rule counts them as yours.
 */
const T0 = 1_800_000_000_000;
const DAY = 86_400_000;
const SHAPE = makeRoute('loop', { length: 1200 });
const SAM = 'friend-sam';

const RECORD: PersistedRunConfig = {
  mode: 'record',
  routeId: null,
  referenceRunId: null,
  targetFinishSec: null,
  primary: 'baseline',
  checkpointInterval: null,
  source: 'gps',
};

type Route = RouteRecord & { profile: TimeProfile };

const runOf = (speed: number, day: number, seed: number) =>
  toEvents(simulateRun(SHAPE, { speed: () => speed, startMs: T0 + day * DAY, seed }).fixes);

let dir: string;
let db: SqlDb;
let real: Route;
let simRoute: Route;
let sample: Route;
let ghostRoute: RouteRecord;
const ghosts: { ghostId: string; homeId: string; placements: Map<string, string>; events: SessionEvent[] }[] = [];

/** Your recording, saved as a route. */
async function ownRoute(name: string, recId: string, opts: { source: 'gps' | 'simulated'; isSample: boolean; seed: number }): Promise<Route> {
  const events = runOf(3, 0, opts.seed);
  await createActiveRun(db, { id: recId, startedAt: T0, config: { ...RECORD, source: opts.source }, isSample: opts.isSample });
  await appendEvents(db, recId, events);
  await completeRun(db, recId, RunSession.replay({ mode: 'record' }, events).summary());
  const built = buildRouteFromRecording(events);
  const route = await createRouteFromRun(db, {
    name,
    runId: recId,
    geometry: built.geometry,
    climbs: built.climbs,
    profileSummary: built.summary,
    isSample: opts.isSample,
  });
  return { ...route, profile: built.profile };
}

/** A run of yours on `route`, against its reference, or against a friend's placement. */
async function ownRun(
  route: Route,
  id: string,
  opts: { source: 'gps' | 'simulated'; isSample?: boolean; day: number; speed: number; seed: number; against?: { runId: string; ghostId: string } },
): Promise<void> {
  const events = runOf(opts.speed, opts.day, opts.seed);
  const raced = opts.against ? (await getRun(db, opts.against.runId))! : null;
  const reference = raced ? raced.summary!.route!.profile : route.profile;
  const config: PersistedRunConfig = {
    ...RECORD,
    mode: 'route',
    routeId: route.id,
    referenceRunId: raced?.id ?? route.referenceRunId,
    source: opts.source,
    ...(raced && {
      opponent: 'friend' as const,
      friend: { ghostId: opts.against!.ghostId, friendId: SAM, name: 'Sam', finishSec: raced.finishSec!, distance: route.geometry.length, simulated: false },
    }),
  };
  await createActiveRun(db, { id, startedAt: T0 + opts.day * DAY, config, isSample: opts.isSample });
  await appendEvents(db, id, events);
  await completeRun(db, id, computeRunProfile(route.geometry, route.climbs, reference, events), route.id);
}

/** Sam's ghost as the import stores it: a home row, and a placement on each route it fits. */
async function friendGhost(ghostId: string, opts: { isSample: boolean; source: 'gps' | 'simulated'; day: number; seed: number }, routes: RouteRecord[]) {
  const events = runOf(4, opts.day, opts.seed);
  const startedAt = T0 + opts.day * DAY;
  const config: PersistedRunConfig = { ...RECORD, source: opts.source, autoPause: false, ghost: { routeName: null, addedAt: T0 + 20 * DAY } };
  const row = { mode: 'record', status: 'completed', source: 'friend', startedAt, isSample: opts.isSample, effort: null, note: null, friendId: SAM, ghostId } as const;
  const recording = RunSession.replay({ mode: 'record' }, events).summary();
  const homeId = `${ghostId}-home`;
  await insertRunRecord(
    db,
    { ...row, id: homeId, routeId: null, endedAt: recording.endedAt, config, summary: recording, finishSec: null, distance: recording.distance },
    events,
  );
  const placements = new Map<string, string>();
  for (const route of routes) {
    const fit = fitGhostToRoute(route, events, { autoPause: false });
    if (!fit.fits) throw new Error(`${ghostId} doesn't fit ${route.name}: ${fit.reason}`);
    const id = `${ghostId}-on-${route.name}`;
    await insertRunRecord(
      db,
      { ...row, id, routeId: route.id, endedAt: fit.summary.endedAt, config: { ...config, routeId: route.id }, summary: fit.summary, finishSec: fit.finishSec, distance: fit.summary.distance },
      events,
    );
    placements.set(route.id, id);
  }
  const ghost = { ghostId, homeId, placements, events };
  ghosts.push(ghost);
  return ghost;
}

const ids = (runs: readonly { id: string }[]) => runs.map((r) => r.id).sort();
const friendIds = () => ghosts.flatMap((g) => [g.homeId, ...g.placements.values()]).sort();
const allRuns = (routeId?: string) => listRuns(db, { routeId, status: 'completed', friends: 'include' });

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ghostpace-friends-'));
  db = await openNodeDb(join(dir, 'test.db'));
  await db.runAsync("INSERT INTO friends (id, name, sent_key, created_at) VALUES (?, 'Sam', 'sam', ?)", [SAM, T0]);
  real = await ownRoute('Riverside', 'rec-real', { source: 'gps', isSample: false, seed: 1 });
  simRoute = await ownRoute('Sim loop', 'rec-sim', { source: 'simulated', isSample: false, seed: 3 });
  sample = await ownRoute('Sample · Loop', 'rec-sample', { source: 'simulated', isSample: true, seed: 5 });
  await ownRun(real, 'mine-real', { source: 'gps', day: 1, speed: 3.1, seed: 2 });
  await ownRun(real, 'sim-real', { source: 'simulated', day: 2, speed: 3.6, seed: 7 });
  await ownRun(simRoute, 'mine-sim', { source: 'simulated', day: 3, speed: 3.1, seed: 4 });
  await ownRun(sample, 'mine-sample', { source: 'simulated', isSample: true, day: 4, speed: 3.1, seed: 6 });
  const routes = [real, simRoute, sample];
  const samReal = await friendGhost('g-real', { isSample: false, source: 'gps', day: 10, seed: 21 }, routes);
  await friendGhost('g-sim', { isSample: false, source: 'simulated', day: 11, seed: 22 }, routes);
  await friendGhost('g-sample-gps', { isSample: true, source: 'gps', day: 12, seed: 23 }, routes);
  await friendGhost('g-sample-sim', { isSample: true, source: 'simulated', day: 13, seed: 24 }, routes);
  // your race against Sam's ghost on your route: yours, and counted as yours
  await ownRun(real, 'vs-sam', { source: 'gps', day: 9, speed: 3.2, seed: 8, against: { runId: samReal.placements.get(real.id)!, ghostId: 'g-real' } });
  // "Add as a Route": a route made from Sam's ghost, whose baseline and reference are his placement
  const built = buildRouteFromRecording(samReal.events);
  const fit = fitGhostToRoute(built, samReal.events, { autoPause: false });
  if (!fit.fits) throw new Error('Sam’s ghost doesn’t fit its own route');
  const ghostRouteId = 'ghost-route';
  const placementId = 'g-real-on-Canal Path';
  await insertRunRecord(
    db,
    {
      id: placementId,
      routeId: ghostRouteId,
      mode: 'record',
      status: 'completed',
      source: 'friend',
      startedAt: T0 + 10 * DAY,
      endedAt: fit.summary.endedAt,
      config: { ...RECORD, routeId: ghostRouteId, autoPause: false, ghost: { routeName: 'Canal Path', addedAt: T0 + 20 * DAY } },
      summary: fit.summary,
      finishSec: fit.finishSec,
      distance: fit.summary.distance,
      isSample: false,
      effort: null,
      note: null,
      friendId: SAM,
      ghostId: 'g-real',
    },
    samReal.events,
  );
  samReal.placements.set(ghostRouteId, placementId);
  await insertRouteRecord(db, {
    id: ghostRouteId,
    name: 'Canal Path',
    createdAt: T0 + 20 * DAY,
    geometry: built.geometry,
    climbs: built.climbs,
    elevationGain: routeGain(built.geometry),
    baselineRunId: placementId,
    referenceRunId: placementId,
    target: null,
    comparisonMode: 'both',
    isSample: false,
  });
  ghostRoute = (await getRoute(db, ghostRouteId))!;
});

afterAll(async () => {
  await db.closeAsync();
  rmSync(dir, { recursive: true, force: true });
});

describe('friends’ runs never count as yours', () => {
  it('the seeded friend rows are all there, and every one fits', async () => {
    expect(friendIds()).toHaveLength(4 + 4 * 3 + 1);
    expect(ids(await listRuns(db, { friends: 'only' }))).toEqual(friendIds());
    expect((await listRuns(db, { friends: 'only' })).every(isFriendRun)).toBe(true);
  });

  it('listRuns leaves them out unless asked', async () => {
    const mine = await listRuns(db);
    expect(mine.some(isFriendRun)).toBe(false);
    expect(ids(mine)).toEqual(['mine-real', 'mine-sample', 'mine-sim', 'rec-real', 'rec-sample', 'rec-sim', 'sim-real', 'vs-sam']);
    expect(ids(await listRuns(db, { routeId: real.id, status: 'completed' }))).toEqual(['mine-real', 'rec-real', 'sim-real', 'vs-sam']);
    expect(ids(await listRuns(db, { routeId: ghostRoute.id }))).toEqual([]);
    expect(ids(await listRuns(db, { friends: 'exclude' }))).toEqual(ids(mine));
    expect(ids(await listRuns(db, { friends: 'include' }))).toEqual([...ids(mine), ...friendIds()].sort());
    expect(ids(await listRuns(db, { routeId: real.id, friends: 'only' }))).toEqual(ghosts.map((g) => g.placements.get(real.id)!).sort());
  });

  it('listRoutes: best, last run, count and order are yours; it counts the ghosts and names a route’s friend', async () => {
    const finish = async (id: string) => (await getRun(db, id))!.finishSec!;
    const startOf = async (id: string) => (await getRun(db, id))!.startedAt;
    const list = await listRoutes(db);
    expect(list.map((r) => r.name)).toEqual(['Canal Path', 'Riverside', 'Sample · Loop', 'Sim loop']);
    const byName = new Map(list.map((r) => [r.name, r]));
    expect(byName.get('Riverside')).toMatchObject({
      bestSec: Math.min(await finish('rec-real'), await finish('mine-real'), await finish('vs-sam')),
      lastRunAt: await startOf('vs-sam'),
      runCount: 4,
      friendGhosts: 4,
      fromFriend: null,
    });
    expect(byName.get('Sim loop')).toMatchObject({
      bestSec: Math.min(await finish('rec-sim'), await finish('mine-sim')),
      lastRunAt: await startOf('mine-sim'),
      runCount: 2,
      friendGhosts: 4,
      fromFriend: null,
    });
    expect(byName.get('Sample · Loop')).toMatchObject({
      bestSec: Math.min(await finish('rec-sample'), await finish('mine-sample')),
      lastRunAt: await startOf('mine-sample'),
      runCount: 2,
      friendGhosts: 4,
      fromFriend: null,
      isSample: true,
    });
    expect(byName.get('Canal Path')).toMatchObject({ bestSec: null, lastRunAt: null, runCount: 0, friendGhosts: 1, fromFriend: 'Sam' });
  });

  it('countedRuns (bests, hill bests, Best Run) never counts them, on a real, a simulated or the sample route', async () => {
    for (const route of [real, simRoute, sample, ghostRoute]) {
      const counted = countedRuns(route, await allRuns(route.id));
      expect(counted.some(isFriendRun)).toBe(false);
      expect(ids(counted)).toEqual(ids(countedRuns(route, await listRuns(db, { routeId: route.id, status: 'completed' }))));
    }
    expect(ids(countedRuns(sample, await allRuns(sample.id)))).toEqual(['mine-sample', 'rec-sample']);
    expect(ids(countedRuns(simRoute, await allRuns(simRoute.id)))).toEqual(['mine-sim', 'rec-sim']);
  });

  it('Best Run and Last Run are your runs', async () => {
    const runs = await allRuns(real.id);
    expect(opponentRunId(real, runs, 'latest')).toBe('vs-sam');
    const best = opponentRunId(real, runs, 'best');
    expect(['rec-real', 'mine-real', 'vs-sam']).toContain(best);
    for (const route of [simRoute, sample]) {
      const theirs = await allRuns(route.id);
      expect(isFriendRun((await getRun(db, opponentRunId(route, theirs, 'latest')))!)).toBe(false);
      expect(isFriendRun((await getRun(db, opponentRunId(route, theirs, 'best')))!)).toBe(false);
    }
  });

  it('a home row is never an unsaved recording to reopen at launch', async () => {
    expect(await getUnsavedRecordingId(db)).toBeNull();
  });

  it('the ghost record leaves out your races against Sam, and the last race is the one asked for', async () => {
    const runs = await allRuns(real.id);
    const mine = runs.filter((r) => r.id === 'mine-real');
    expect(raceResult(runs.find((r) => r.id === 'vs-sam')!)).not.toBeNull();
    expect(isFriendRace(runs.find((r) => r.id === 'vs-sam')!)).toBe(true);
    expect(ghostRecordFor(false, runs)).toEqual(raceTally(mine.map(raceResult)));
    // own-ghost callers: your newest race against your own ghost (a simulated one is shown, labelled)
    expect(lastRace(runs)?.run.id).toBe('sim-real');
    // a friend caller: only races against that ghost
    expect(lastRace(runs, 'g-real')?.run.id).toBe('vs-sam');
    expect(lastRace(runs, 'g-sim')).toBeNull();
    const sampleRuns = await allRuns(sample.id);
    expect(ghostRecordFor(true, sampleRuns)).toEqual(raceTally(sampleRuns.filter((r) => r.id === 'mine-sample').map(raceResult)));
  });

  it('a friend’s run can’t become a reference or the baseline', async () => {
    const placement = ghosts[0].placements.get(real.id)!;
    await expect(setReferenceRun(db, real.id, placement)).rejects.toThrow('Only your own runs can be a reference.');
    await expect(replaceBaseline(db, real.id, placement)).rejects.toThrow('Only your own runs can be the baseline.');
    expect(await getRoute(db, real.id)).toMatchObject({ baselineRunId: 'rec-real', referenceRunId: 'rec-real' });
    // your own run still can
    await setReferenceRun(db, real.id, 'mine-real');
    await setReferenceRun(db, real.id, 'rec-real');
  });

  it('copyRun keeps the friend and the ghost', async () => {
    const placement = ghostRoute.baselineRunId;
    await copyRun(db, placement, 'copied', ghostRoute.id);
    expect(await getRun(db, 'copied')).toMatchObject({ source: 'friend', friendId: SAM, ghostId: 'g-real', routeId: ghostRoute.id });
    await deleteRun(db, 'copied');
  });

  it('a route made from Sam’s ghost exports its geometry as GPX, never his timed track', async () => {
    const gpx = await routeGpx(db, ghostRoute);
    expect(gpx).not.toMatch(/<time>/);
    expect(gpx.match(/<trkpt /g)).toHaveLength(ghostRoute.geometry.points.length);
    // your own route still exports your track with its times
    expect(await routeGpx(db, real)).toMatch(/<time>/);
  });

  it('totals, streaks and records never count them, even with only sample runs', async () => {
    const everything: RunRecord[] = await listRuns(db, { status: 'completed', friends: 'include' });
    expect(activityRuns(everything).counted.some(isFriendRun)).toBe(false);
    const sampleOnly = everything.filter((r) => r.isSample);
    expect(activityRuns(sampleOnly).sample).toBe(true);
    expect(activityRuns(sampleOnly).counted.some(isFriendRun)).toBe(false);
    expect(recordsFor(everything)).toEqual(recordsFor(everything.filter((r) => !isFriendRun(r))));
    expect(recordsFor(sampleOnly)).toEqual(recordsFor(sampleOnly.filter((r) => !isFriendRun(r))));
    const sampleGhost = everything.find((r) => isFriendRun(r) && r.isSample)!;
    expect(recordsSetByRun(sampleGhost, everything)).toBeNull();
    const mineSample = everything.find((r) => r.id === 'mine-sample')!;
    expect(recordsSetByRun(mineSample, everything)).toEqual(recordsSetByRun(mineSample, everything.filter((r) => !isFriendRun(r))));
  });
});
