/** @jest-environment node */
/// <reference types="node" />
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  RunSession,
  buildRouteFromRecording,
  climbBests,
  makeRoute,
  primaryReading,
  simulateRun,
  toEvents,
  twoHills,
  raceResult,
  type GpsFix,
  type LiveActivityPayload,
  type RunSummary,
  type SessionEvent,
} from '@/core';
import {
  DEFAULT_SETTINGS,
  addGhost,
  appendEvents,
  completeRun,
  createActiveRun,
  createRouteFromRun,
  deleteRun,
  getActiveRun,
  getGhost,
  getRoute,
  getRun,
  getRunEvents,
  getUnsavedRecordingId,
  listRuns,
  saveSettings,
  setTarget,
  type RunSource,
  type SqlDb,
} from '@/data';
import { additionFor, ghostText, parsedGhost } from '@/data/testing/ghost-fixtures';
import { openNodeDb } from '@/data/testing/node-sqlite';

import { RunController, cueOptions, type ControllerState, type RunControllerDeps, type StartRunOptions } from '../run-controller';

const T0 = 1_800_000_000_000;
const ROUTE = makeRoute('loop', { length: 1500, elevation: twoHills(1500) });

let dir: string;
let db: SqlDb;
let clock: number;
let calls: string[];
/** When set, starting location fails as it does without location access. */
let locationError: Error | null;

function deps(over: Partial<RunControllerDeps> = {}): RunControllerDeps {
  return {
    db: async () => db,
    location: {
      start: async () => {
        calls.push('location.start');
        if (locationError) throw locationError;
        return 'background';
      },
      stop: async () => {
        calls.push('location.stop');
      },
    },
    feedback: { play: (cues) => calls.push(`cue:${cues.map((c) => c.kind).join(',')}`), tap: (k) => calls.push(`tap:${k}`) },
    liveActivity: {
      start: () => calls.push('la.start'),
      update: () => calls.push('la.update'),
      end: () => calls.push('la.end'),
    },
    keepAwake: { on: () => calls.push('awake.on'), off: () => calls.push('awake.off') },
    now: () => clock,
    ...over,
  };
}

/** The same database, but its next write of a run's events fails, as on a full disk (rolling back the batch). */
function flakyDb(): { db: SqlDb; failNext: () => void } {
  let fail = false;
  return {
    failNext: () => (fail = true),
    db: {
      execAsync: (sql) => db.execAsync(sql),
      runAsync: async (sql, params) => {
        if (fail && /INSERT INTO run_(fixes|markers)/.test(sql)) {
          fail = false;
          throw new Error('database or disk is full');
        }
        return db.runAsync(sql, params);
      },
      getAllAsync: (sql, params) => db.getAllAsync(sql, params),
      getFirstAsync: (sql, params) => db.getFirstAsync(sql, params),
      closeAsync: () => db.closeAsync(),
      withTransactionAsync: (fn) => db.withTransactionAsync(fn),
    },
  };
}

/** Saves a recorded 1.5 km loop as a route; returns its id. The recording is simulated unless `source` says. */
async function seedRoute(source: RunSource = 'simulated'): Promise<string> {
  const events = toEvents(simulateRun(ROUTE, { speed: () => 3, startMs: T0 - 86_400_000, seed: 11 }).fixes);
  await createActiveRun(db, {
    id: 'rec',
    startedAt: T0 - 86_400_000,
    config: { mode: 'record', routeId: null, referenceRunId: null, targetFinishSec: null, primary: 'baseline', checkpointInterval: null, source },
  });
  await appendEvents(db, 'rec', events);
  await completeRun(db, 'rec', RunSession.replay({ mode: 'record' }, events).summary());
  const built = buildRouteFromRecording(events);
  const route = await createRouteFromRun(db, { name: 'Hills loop', runId: 'rec', geometry: built.geometry, climbs: built.climbs, profileSummary: built.summary });
  return route.id;
}

function secondRun(): GpsFix[] {
  return simulateRun(ROUTE, { speed: () => 3.1, startMs: T0 + 1000, seed: 12 }).fixes;
}

async function feed(c: RunController, fixes: GpsFix[], batch = 10): Promise<void> {
  for (let i = 0; i < fixes.length; i += batch) {
    const chunk = fixes.slice(i, i + batch);
    clock = chunk[chunk.length - 1].t;
    await c.ingestFixes(chunk);
  }
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ghostpace-ctl-'));
  db = await openNodeDb(join(dir, 'test.db'));
  clock = T0;
  calls = [];
  locationError = null;
});

afterEach(async () => {
  await db.closeAsync();
  rmSync(dir, { recursive: true, force: true });
});

describe('RunController', () => {
  it('recovers an interrupted route run from storage and finishes it', async () => {
    const routeId = await seedRoute();
    const fixes = secondRun();
    const a = new RunController(deps());
    await a.startRun({ mode: 'route', routeId, targetFinishSec: 480, source: 'gps' });
    await feed(a, fixes.slice(0, 300));
    const before = a.getSnapshot().snapshot!;
    expect(before.route?.match).toBe('onRoute');

    // the app is killed; iOS relaunches it for the next location batch
    const b = new RunController(deps());
    expect(await b.recover()).toBe(true);
    const after = b.getSnapshot().snapshot!;
    expect(after.route!.progress).toBeCloseTo(before.route!.progress, 6);
    expect(after.route!.baseline!.advantage).toBeCloseTo(before.route!.baseline!.advantage, 6);
    expect(after.route!.ghost!.advantage).toBeCloseTo(before.route!.ghost!.advantage, 6);
    expect(after.distance).toBeCloseTo(before.distance, 6);

    await feed(b, fixes.slice(300));
    clock = fixes[fixes.length - 1].t + 5000;
    const { runId, summary } = await b.finish();
    expect(summary.route?.completed).toBe(true);
    const stored = await getRun(db, runId);
    expect(stored?.status).toBe('completed');
    expect(stored?.routeId).toBe(routeId);
    expect(stored?.finishSec).toBeCloseTo(summary.route!.finishSec!, 6);
    expect(await getActiveRun(db)).toBeNull();
    expect(b.getSnapshot().status).toBe('idle');
  });

  it('a recovered run picks up from the background task without an explicit recover()', async () => {
    const routeId = await seedRoute();
    const fixes = secondRun();
    const a = new RunController(deps());
    await a.startRun({ mode: 'route', routeId, source: 'gps' });
    await feed(a, fixes.slice(0, 100));
    const b = new RunController(deps());
    await feed(b, fixes.slice(100, 110));
    expect(b.getSnapshot().status).toBe('active');
    expect((await getRunEvents(db, b.getSnapshot().runId!)).filter((e) => e.type === 'fix')).toHaveLength(110);
  });

  it('ignores a duplicated GPS batch', async () => {
    const routeId = await seedRoute();
    const fixes = secondRun().slice(0, 60);
    const c = new RunController(deps());
    await c.startRun({ mode: 'route', routeId, source: 'gps' });
    await feed(c, fixes);
    const d1 = c.getSnapshot().snapshot!.distance;
    await c.ingestFixes(fixes.slice(40));
    expect(c.getSnapshot().snapshot!.distance).toBe(d1);
    await c.pause(); // flushes
    expect((await getRunEvents(db, c.getSnapshot().runId!)).filter((e) => e.type === 'fix')).toHaveLength(60);
  });

  it('record mode finishes as a completed run without a route', async () => {
    const c = new RunController(deps());
    await c.startRun({ mode: 'record', source: 'gps' });
    await feed(c, simulateRun(ROUTE, { speed: () => 3, startMs: T0 + 500, seed: 3 }).fixes);
    const { runId, summary } = await c.finish();
    expect(summary.route).toBeNull();
    expect(summary.distance).toBeGreaterThan(1400);
    const run = await getRun(db, runId);
    expect(run).toMatchObject({ status: 'completed', routeId: null, mode: 'record' });
    expect(calls).toEqual(expect.arrayContaining(['location.start', 'location.stop', 'awake.on', 'awake.off', 'tap:start', 'tap:finish', 'la.start', 'la.end']));
  });

  it('pause and resume are persisted immediately and do not move the run clock', async () => {
    const c = new RunController(deps());
    await c.startRun({ mode: 'record', source: 'gps' });
    const fixes = simulateRun(ROUTE, { speed: () => 3, startMs: T0 + 500, seed: 4 }).fixes;
    await feed(c, fixes.slice(0, 30));
    clock += 1000;
    await c.pause();
    const runSec = c.getSnapshot().snapshot!.runSec;
    clock += 120_000;
    c.tick();
    expect(c.getSnapshot().snapshot!.runSec).toBeCloseTo(runSec, 6);
    await c.resume();
    const events = await getRunEvents(db, c.getSnapshot().runId!);
    expect(events.map((e) => e.type).filter((t) => t !== 'fix')).toEqual(['start', 'pause', 'resume']);
  });

  it('discard removes the run entirely', async () => {
    const c = new RunController(deps());
    await c.startRun({ mode: 'record', source: 'gps' });
    await feed(c, secondRun().slice(0, 20));
    await c.discard();
    expect(await listRuns(db)).toHaveLength(0);
    expect(c.getSnapshot().status).toBe('idle');
  });

  it('loads earlier hill times so the run knows your best on each climb', async () => {
    const routeId = await seedRoute();
    const c = new RunController(deps());
    await c.startRun({ mode: 'route', routeId, source: 'gps' });
    let best: number | null = null;
    const fixes = secondRun();
    for (let i = 0; i < fixes.length && best === null; i += 10) {
      await feed(c, fixes.slice(i, i + 10));
      best = c.getSnapshot().snapshot?.route?.upcomingClimb?.bestSec ?? null;
    }
    expect(best).not.toBeNull();
    expect(best!).toBeGreaterThan(30);
  });

  it('knows the route’s best finish so far, for "new best" at the finish', async () => {
    const routeId = await seedRoute();
    const baseline = (await listRuns(db, { routeId }))[0];
    const c = new RunController(deps());
    await c.startRun({ mode: 'route', routeId, source: 'gps' });
    await feed(c, secondRun());
    clock += 5000;
    const { summary } = await c.finish();
    expect(summary.route!.previousBestSec).toBeCloseTo(baseline.finishSec!, 6);
    expect(summary.route!.finishSec!).toBeLessThan(baseline.finishSec!); // 3.1 m/s against 3 m/s
    expect(calls.some((x) => x.startsWith('cue:') && x.includes('routeComplete'))).toBe(true);
  });

  it('auto-pause from Settings leaves a stop out of the run and survives recovery', async () => {
    await saveSettings(db, { autoPause: true });
    const fixes = simulateRun(ROUTE, { speed: () => 3, startMs: T0 + 500, seed: 6, stops: [{ atSec: 120, durationSec: 60 }] }).fixes;
    const a = new RunController(deps());
    await a.startRun({ mode: 'record', source: 'gps' });
    await feed(a, fixes.slice(0, 150)); // into the stop
    expect(a.getSnapshot().snapshot?.autoPaused).toBe(true);
    const b = new RunController(deps()); // crash and recover mid-stop
    expect(await b.recover()).toBe(true);
    expect(b.getSnapshot().snapshot?.runSec).toBeCloseTo(a.getSnapshot().snapshot!.runSec, 6);
    await feed(b, fixes.slice(150));
    const { runId, summary } = await b.finish();
    expect(summary.autoPausedSec).toBeGreaterThan(50);
    expect((await getRun(db, runId))?.config.autoPause).toBe(true);
  });

  it('uses the route’s negative-split ghost and keeps it through recovery', async () => {
    const routeId = await seedRoute();
    await setTarget(db, routeId, { kind: 'improvementSeconds', seconds: 20, negativeSplitPercent: 4 }, 'both');
    const fixes = secondRun();
    const a = new RunController(deps());
    await a.startRun({ mode: 'route', routeId, source: 'gps' });
    expect((await getRun(db, a.getSnapshot().runId!))?.config.negativeSplitPercent).toBe(4);
    await feed(a, fixes.slice(0, 200));
    const b = new RunController(deps());
    expect(await b.recover()).toBe(true);
    expect(b.getSnapshot().snapshot!.route!.ghost!.advantage).toBeCloseTo(a.getSnapshot().snapshot!.route!.ghost!.advantage, 6);

    // the same run against an even ghost is less far ahead early on (the negative-split ghost starts slower)
    const ahead = b.getSnapshot().snapshot!.route!.ghost!.advantage;
    await b.discard();
    await setTarget(db, routeId, { kind: 'improvementSeconds', seconds: 20 }, 'both');
    clock = T0;
    const even = new RunController(deps());
    await even.startRun({ mode: 'route', routeId, source: 'gps' });
    await feed(even, fixes.slice(0, 200));
    expect(ahead).toBeGreaterThan(even.getSnapshot().snapshot!.route!.ghost!.advantage + 1);
  });

  it('races the best or last run for this run only, and keeps it through recovery', async () => {
    const routeId = await seedRoute();
    const first = new RunController(deps());
    await first.startRun({ mode: 'route', routeId, source: 'gps' });
    await feed(first, secondRun()); // 3.1 m/s: faster than the 3 m/s recording
    clock += 5000;
    const { runId: fastId } = await first.finish();

    clock = T0 + 2 * 86_400_000;
    const c = new RunController(deps());
    await c.startRun({ mode: 'route', routeId, opponent: 'best', source: 'gps' });
    expect(c.getSnapshot().opponent).toBe('best');
    const stored = await getRun(db, c.getSnapshot().runId!);
    expect(stored?.config).toMatchObject({ referenceRunId: fastId, opponent: 'best' });
    expect((await getRoute(db, routeId))?.referenceRunId).toBe('rec'); // unchanged
    const b = new RunController(deps());
    expect(await b.recover()).toBe(true);
    expect(b.getSnapshot().opponent).toBe('best');
    await b.discard();

    const d = new RunController(deps());
    await d.startRun({ mode: 'route', routeId, opponent: 'latest', source: 'gps' });
    expect((await getRun(db, d.getSnapshot().runId!))?.config.referenceRunId).toBe(fastId);
    await d.discard();
    const e = new RunController(deps());
    await e.startRun({ mode: 'route', routeId, source: 'gps' });
    expect(e.getSnapshot().opponent).toBe('reference');
    expect((await getRun(db, e.getSnapshot().runId!))?.config.referenceRunId).toBe('rec');
  });

  it('applies the route’s comparison: reference only, ghost only, or both led by the setting', async () => {
    const routeId = await seedRoute();
    const start = async () => {
      const c = new RunController(deps());
      await c.startRun({ mode: 'route', routeId, source: 'gps' });
      const config = (await getRun(db, c.getSnapshot().runId!))!.config;
      await c.discard();
      return { target: config.targetFinishSec, primary: config.primary };
    };
    const target = { kind: 'improvementSeconds', seconds: 20 } as const;
    await setTarget(db, routeId, target, 'baseline');
    expect(await start()).toEqual({ target: null, primary: 'baseline' });
    await setTarget(db, routeId, target, 'ghost');
    await saveSettings(db, { defaultPrimary: 'baseline' });
    expect(await start()).toMatchObject({ primary: 'ghost' });
    await setTarget(db, routeId, target, 'both');
    expect(await start()).toMatchObject({ primary: 'baseline' }); // Settings › Lead with Reference
    await saveSettings(db, { defaultPrimary: 'ghost' });
    const both = await start();
    expect(both.primary).toBe('ghost');
    expect(both.target).toBeGreaterThan(0);
  });

  it('publishes the gap over the run so far, with a scale that never shrinks', async () => {
    const routeId = await seedRoute();
    const c = new RunController(deps());
    await c.startRun({ mode: 'route', routeId, targetFinishSec: 400, source: 'gps' });
    expect(c.getSnapshot()).toMatchObject({ trail: { points: [], maxAhead: 0, maxBehind: 0 }, gapScale: 10, lastPass: null });
    const fixes = secondRun(); // 3.1 m/s against a 3.75 m/s ghost: the gap grows past several scales
    let lastD = 0;
    let lastCount = 0;
    let lastScale = 10;
    for (let i = 0; i < fixes.length; i += 10) {
      await feed(c, fixes.slice(i, i + 10));
      const { trail, gapScale, snapshot } = c.getSnapshot();
      const points = trail!.points;
      const reading = primaryReading(snapshot!)!.reading;
      if (points.length === 0) {
        expect(reading).toBeNull();
        continue;
      }
      const last = points[points.length - 1];
      expect(last.advantage).toBe(reading!.advantage);
      expect(last.d).toBeGreaterThanOrEqual(lastD);
      if (i < 150) expect(points.length).toBeGreaterThan(lastCount); // not thinned yet
      expect(points.length).toBeLessThanOrEqual(160);
      expect(gapScale).toBeGreaterThanOrEqual(lastScale);
      lastD = last.d;
      lastCount = points.length;
      lastScale = gapScale;
    }
    expect(lastD).toBeGreaterThan(1400);
    expect(lastScale).toBeGreaterThan(60);
  });

  it('keeps the scale when a gap closes again', async () => {
    const routeId = await seedRoute();
    // well ahead of the 3 m/s reference by 700 m, then slow enough to give it all back
    const fixes = simulateRun(ROUTE, { speed: (d) => (d < 700 ? 4.2 : 2.2), startMs: T0 + 1000, seed: 13 }).fixes;
    const c = new RunController(deps());
    await c.startRun({ mode: 'route', routeId, source: 'gps' });
    let lastScale = 10;
    let closed = false;
    for (let i = 0; i < fixes.length; i += 10) {
      await feed(c, fixes.slice(i, i + 10));
      const { gapScale, snapshot } = c.getSnapshot();
      expect(gapScale).toBeGreaterThanOrEqual(lastScale);
      lastScale = gapScale;
      const reading = primaryReading(snapshot!)!.reading;
      if (snapshot!.route!.progress > 700 && reading && Math.abs(reading.advantage) < 5) {
        closed = true;
        expect(gapScale).toBe(120);
      }
    }
    expect(closed).toBe(true);
  });

  it('has no race to show in record mode', async () => {
    const none = { trail: null, gapScale: 10, lastPass: null, referenceFinishSec: null, targetFinishSec: null };
    const c = new RunController(deps());
    expect(c.getSnapshot()).toMatchObject(none);
    await c.startRun({ mode: 'record', source: 'gps' });
    await feed(c, secondRun().slice(0, 60));
    expect(c.getSnapshot()).toMatchObject({ status: 'active', ...none });
  });

  it('publishes the raced run’s own finish time, not the target', async () => {
    const routeId = await seedRoute();
    const recorded = (await listRuns(db, { routeId }))[0];
    const first = new RunController(deps());
    await first.startRun({ mode: 'route', routeId, targetFinishSec: 400, source: 'gps' });
    expect(first.getSnapshot().referenceFinishSec).toBeCloseTo(recorded.finishSec!, 6);
    expect(first.getSnapshot().targetFinishSec).toBe(400);
    await feed(first, secondRun());
    clock += 5000;
    const { summary } = await first.finish();
    expect(first.getSnapshot().referenceFinishSec).toBeNull();

    clock = T0 + 2 * 86_400_000;
    const a = new RunController(deps());
    await a.startRun({ mode: 'route', routeId, opponent: 'best', source: 'gps' });
    expect(a.getSnapshot().referenceFinishSec).toBeCloseTo(summary.route!.finishSec!, 6);
    const b = new RunController(deps());
    expect(await b.recover()).toBe(true);
    expect(b.getSnapshot().referenceFinishSec).toBeCloseTo(summary.route!.finishSec!, 6);
  });

  it('reports the ghost passing you, and not again after a recovery', async () => {
    const routeId = await seedRoute();
    // ahead of the 3 m/s reference for 600 m, then slow enough to drop behind it by about 900 m
    const fixes = simulateRun(ROUTE, { speed: (d) => (d < 600 ? 3.3 : 2.3), startMs: T0 + 1000, seed: 13 }).fixes;
    const a = new RunController(deps());
    await a.startRun({ mode: 'route', routeId, source: 'gps' });
    await feed(a, fixes.slice(0, 180));
    expect(primaryReading(a.getSnapshot().snapshot!)!.reading!.status).toBe('ahead');
    expect(a.getSnapshot().lastPass).toBeNull(); // the first side is not a pass
    await feed(a, fixes.slice(180, 450));
    const before = a.getSnapshot();
    expect(primaryReading(before.snapshot!)!.reading!.status).toBe('behind');
    expect(before.lastPass?.side).toBe('behind');
    expect(before.lastPass!.runSec).toBeGreaterThan(180);
    expect(before.lastPass!.runSec).toBeLessThan(before.snapshot!.runSec);

    const b = new RunController(deps());
    expect(await b.recover()).toBe(true);
    expect(b.getSnapshot().trail!.points.length).toBeGreaterThan(50);
    expect(b.getSnapshot().trail).toEqual(before.trail);
    expect(b.getSnapshot().gapScale).toBe(before.gapScale);
    expect(b.getSnapshot().lastPass).toBeNull();
    await feed(b, fixes.slice(450, 480)); // still behind
    expect(b.getSnapshot().lastPass).toBeNull();
  });

  it('holds a pass back until the reading is reliable', async () => {
    const routeId = await seedRoute();
    // drops behind the reference while the GPS is poor (fixes 201 to 399)
    const fixes = simulateRun(ROUTE, { speed: (d) => (d < 600 ? 3.3 : 2.3), startMs: T0 + 1000, seed: 13 }).fixes.map((f, i) =>
      i > 200 && i < 400 ? { ...f, hAcc: 45 } : f,
    );
    const c = new RunController(deps());
    await c.startRun({ mode: 'route', routeId, source: 'gps' });
    await feed(c, fixes.slice(0, 200));
    expect(c.getSnapshot().snapshot!.route).toMatchObject({ reliable: true, baseline: { status: 'ahead' } });
    await feed(c, fixes.slice(200, 390));
    expect(c.getSnapshot().snapshot!.route).toMatchObject({ reliable: false, baseline: { status: 'behind' } });
    expect(c.getSnapshot().lastPass).toBeNull();
    await feed(c, fixes.slice(390, 430));
    expect(c.getSnapshot().snapshot!.route!.reliable).toBe(true);
    expect(c.getSnapshot().lastPass?.side).toBe('behind');
    expect(c.getSnapshot().lastPass!.runSec).toBeGreaterThan(390);
  });

  it('switching the comparison switches the trail and is not a pass', async () => {
    const routeId = await seedRoute();
    // ahead of the reference throughout; behind the 400 s ghost from the start
    const fixes = secondRun();
    const c = new RunController(deps());
    await c.startRun({ mode: 'route', routeId, targetFinishSec: 400, primary: 'ghost', source: 'gps' });
    await feed(c, fixes.slice(0, 250));
    const ghost = c.getSnapshot();
    expect(ghost.trail!.maxBehind).toBeGreaterThan(10);
    c.setPrimary('baseline');
    const reference = c.getSnapshot();
    const points = reference.trail!.points;
    expect(reference.snapshot!.route!.baseline!.status).toBe('ahead');
    expect(points[points.length - 1].advantage).toBe(reference.snapshot!.route!.baseline!.advantage);
    expect(reference.trail).not.toEqual(ghost.trail);
    expect(reference.lastPass).toBeNull();
    await feed(c, fixes.slice(250, 280));
    expect(c.getSnapshot().lastPass).toBeNull();
    c.setPrimary('ghost');
    expect(c.getSnapshot().lastPass).toBeNull();
    expect(c.getSnapshot().trail!.maxBehind).toBeGreaterThanOrEqual(ghost.trail!.maxBehind);
  });

  it('a switched comparison is stored, so a run recovered after a relaunch still leads with it', async () => {
    const routeId = await seedRoute();
    const fixes = secondRun();
    const a = new RunController(deps());
    await a.startRun({ mode: 'route', routeId, targetFinishSec: 400, primary: 'ghost', source: 'gps' });
    await feed(a, fixes.slice(0, 100));
    a.setPrimary('baseline');
    await feed(a, fixes.slice(100, 200));
    // iOS ends the app; it relaunches into the same run
    const b = new RunController(deps());
    expect(await b.recover()).toBe(true);
    expect(primaryReading(b.getSnapshot().snapshot!)!.kind).toBe('baseline');
    expect((await getActiveRun(db))!.run.config.primary).toBe('baseline');
  });

  it('switching the comparison does not play the passing cue', async () => {
    const routeId = await seedRoute();
    const fixes = secondRun(); // ahead of the reference, behind the 400 s ghost
    const c = new RunController(deps());
    await c.startRun({ mode: 'route', routeId, targetFinishSec: 400, primary: 'ghost', source: 'gps' });
    await feed(c, fixes.slice(0, 300));
    calls = [];
    c.setPrimary('baseline');
    expect(c.getSnapshot().snapshot!.route!.baseline!.advantage).toBeGreaterThan(5); // over the cue threshold
    await feed(c, fixes.slice(300, 345));
    c.setPrimary('ghost');
    expect(c.getSnapshot().snapshot!.route!.ghost!.advantage).toBeLessThan(-5);
    await feed(c, fixes.slice(345, 390));
    expect(calls.filter((x) => x.includes('statusChange'))).toEqual([]);
  });

  it('switching clears a pass of the other comparison', async () => {
    const routeId = await seedRoute();
    const fixes = simulateRun(ROUTE, { speed: (d) => (d < 600 ? 3.3 : 2.3), startMs: T0 + 1000, seed: 13 }).fixes;
    const c = new RunController(deps());
    await c.startRun({ mode: 'route', routeId, targetFinishSec: 900, primary: 'baseline', source: 'gps' });
    await feed(c, fixes.slice(0, 450));
    expect(c.getSnapshot().lastPass?.side).toBe('behind');
    c.setPrimary('ghost'); // far ahead of a 900 s ghost
    expect(c.getSnapshot().snapshot!.route!.ghost!.status).toBe('ahead');
    expect(c.getSnapshot().lastPass).toBeNull();
  });

  it('turns the Announce settings into cue options', () => {
    expect(cueOptions(DEFAULT_SETTINGS)).toEqual({ thresholdSec: 5, cooldownSec: 30, checkpoints: true, statusChanges: true, hills: true });
    expect(cueOptions({ ...DEFAULT_SETTINGS, cueSplits: false, cueStatusChanges: false, cueHills: false })).toMatchObject({
      checkpoints: false,
      statusChanges: false,
      hills: false,
    });
  });

  it('refuses to start a second run', async () => {
    const c = new RunController(deps());
    await c.startRun({ mode: 'record', source: 'gps' });
    await expect(c.startRun({ mode: 'record', source: 'gps' })).rejects.toThrow(/already/);
  });

  it('a start whose location fails leaves nothing behind, and the next Start works', async () => {
    locationError = new Error('Not authorized to use location services');
    const c = new RunController(deps());
    await expect(c.startRun({ mode: 'record', source: 'gps' })).rejects.toThrow(/Not authorized/);
    expect(c.getSnapshot().status).toBe('idle');
    expect(await listRuns(db)).toHaveLength(0);
    expect(calls).toEqual(expect.arrayContaining(['awake.off']));
    expect(calls).not.toContain('la.start');
    locationError = null;
    await c.startRun({ mode: 'record', source: 'gps' });
    expect(c.getSnapshot()).toMatchObject({ status: 'active', tracking: 'background' });
  });

  it('a start whose first write fails leaves no run behind', async () => {
    const f = flakyDb();
    const c = new RunController(deps({ db: async () => f.db }));
    f.failNext();
    await expect(c.startRun({ mode: 'record', source: 'gps' })).rejects.toThrow(/full/);
    expect(await listRuns(db)).toHaveLength(0);
    await c.startRun({ mode: 'record', source: 'gps' });
    expect(c.getSnapshot().status).toBe('active');
  });

  it('a run left without its start event (the app ended in between) is not reopened', async () => {
    await createActiveRun(db, {
      id: 'half',
      startedAt: T0,
      config: { mode: 'record', routeId: null, referenceRunId: null, targetFinishSec: null, primary: 'baseline', checkpointInterval: null, source: 'gps' },
    });
    const c = new RunController(deps());
    expect(await c.recover()).toBe(false);
    expect(await listRuns(db)).toHaveLength(0);
  });

  it('a run recovered without location access is shown, to finish or discard, and picks GPS up once allowed', async () => {
    const fixes = simulateRun(ROUTE, { speed: () => 3, startMs: T0 + 500, seed: 4 }).fixes;
    const a = new RunController(deps());
    await a.startRun({ mode: 'record', source: 'gps' });
    await feed(a, fixes.slice(0, 120)); // then iOS ends the app; "Allow Once" expires
    const recorded = a.getSnapshot().snapshot!.distance;

    locationError = new Error('Not authorized to use location services');
    calls = [];
    let ticking = false;
    const b = new RunController(deps({ ticker: () => ((ticking = true), () => (ticking = false)) }));
    expect(await b.recover()).toBe(true);
    expect(b.getSnapshot()).toMatchObject({ status: 'active', tracking: null });
    expect(b.getSnapshot().snapshot!.distance).toBeCloseTo(recorded, 6);
    expect(ticking).toBe(true);
    expect(calls).toContain('awake.on');

    await b.retryTracking(); // still not allowed
    expect(b.getSnapshot().tracking).toBeNull();
    locationError = null; // allowed in Settings, back in the app
    await b.retryTracking();
    expect(b.getSnapshot().tracking).toBe('background');
    await feed(b, fixes.slice(120, 140));
    const { summary } = await b.finish();
    expect(summary.distance).toBeGreaterThan(recorded);
    expect(ticking).toBe(false);
  });

  it('a failed write keeps its events for the next one', async () => {
    const f = flakyDb();
    const c = new RunController(deps({ db: async () => f.db }));
    await c.startRun({ mode: 'record', source: 'gps' });
    const fixes = simulateRun(ROUTE, { speed: () => 3, startMs: T0 + 500, seed: 4 }).fixes.slice(0, 100);
    await feed(c, fixes.slice(0, 40));
    f.failNext();
    await expect(feed(c, fixes.slice(40, 50))).rejects.toThrow(/full/);
    await feed(c, fixes.slice(50)); // storage works again
    await c.pause(); // writes everything pending
    const stored = (await getRunEvents(db, c.getSnapshot().runId!)).filter((e) => e.type === 'fix');
    expect(stored).toHaveLength(100);
  });

  it('a pause whose write failed is still there after a relaunch', async () => {
    const f = flakyDb();
    const a = new RunController(deps({ db: async () => f.db }));
    await a.startRun({ mode: 'record', source: 'gps' });
    const fixes = simulateRun(ROUTE, { speed: () => 3, startMs: T0 + 500, seed: 4 }).fixes;
    await feed(a, fixes.slice(0, 60));
    f.failNext();
    await expect(a.pause()).rejects.toThrow(/full/); // the screen shows Paused
    await feed(a, fixes.slice(60, 70)); // the next write takes the pause along
    const b = new RunController(deps());
    await b.recover();
    expect(b.getSnapshot().snapshot!.phase).toBe('paused');
  });

  it('a retried finish keeps the first finish and its last fixes, once', async () => {
    const f = flakyDb();
    const c = new RunController(deps({ db: async () => f.db }));
    await c.startRun({ mode: 'record', source: 'gps' });
    await feed(c, simulateRun(ROUTE, { speed: () => 3, startMs: T0 + 500, seed: 4 }).fixes.slice(0, 98));
    clock += 2000;
    f.failNext();
    await expect(c.finish()).rejects.toThrow(/full/); // "Could Not Save"
    clock += 30_000; // Finish, again
    const { runId, summary } = await c.finish();
    const events = await getRunEvents(db, runId);
    expect(events.flatMap((e) => (e.type === 'finish' ? [e.t] : []))).toEqual([summary.endedAt]);
    expect(events.filter((e) => e.type === 'fix')).toHaveLength(98);
    expect((await getRun(db, runId))?.status).toBe('completed');
  });

  it('a run reopened long after it stopped (a dead battery) waits, paused where its record ends', async () => {
    const fixes = simulateRun(ROUTE, { speed: () => 3, startMs: T0 + 500, seed: 4 }).fixes;
    const a = new RunController(deps());
    await a.startRun({ mode: 'record', source: 'gps' });
    await feed(a, fixes.slice(0, 120));
    await feed(a, fixes.slice(120, 125)); // stored up to here (the 5 s write)
    const stoppedAt = a.getSnapshot().snapshot!.runSec;
    const lastT = fixes[124].t;

    clock = lastT + 90 * 60_000; // charged and reopened 90 minutes later
    const b = new RunController(deps());
    expect(await b.recover()).toBe(true);
    clock += 5000;
    b.tick();
    expect(b.getSnapshot().snapshot).toMatchObject({ phase: 'paused' });
    expect(b.getSnapshot().snapshot!.runSec).toBeCloseTo(stoppedAt, 6);
    const markers = (await getRunEvents(db, b.getSnapshot().runId!)).filter((e) => e.type === 'pause');
    expect(markers).toEqual([{ type: 'pause', t: lastT }]);
    await b.ingestFixes([{ ...fixes[125], t: clock }]); // a fix at home is not part of the run
    const { summary } = await b.finish();
    expect(summary.runSec).toBeCloseTo(stoppedAt, 6);

    // a short gap (iOS relaunching the app in the background) runs on as before
    const c = new RunController(deps());
    await c.startRun({ mode: 'record', source: 'gps' });
    const later = simulateRun(ROUTE, { speed: () => 3, startMs: clock + 500, seed: 4 }).fixes;
    await feed(c, later.slice(0, 60));
    clock = later[59].t + 3 * 60_000;
    const d = new RunController(deps());
    expect(await d.recover()).toBe(true);
    expect(d.getSnapshot().snapshot!.phase).toBe('running');
  });

  it('an auto-pause stops and restarts the Lock Screen timer at once', async () => {
    await saveSettings(db, { autoPause: true });
    const updates: { at: number; p: LiveActivityPayload }[] = [];
    const c = new RunController(
      deps({ liveActivity: { start: () => undefined, update: (p) => updates.push({ at: clock, p }), end: () => undefined } }),
    );
    await c.startRun({ mode: 'record', source: 'gps' });
    const fixes = simulateRun(ROUTE, { speed: () => 3, startMs: T0 + 500, seed: 6, stops: [{ atSec: 120, durationSec: 60 }] }).fixes;
    let was = false;
    const flips: number[] = [];
    for (const f of fixes.slice(0, 260)) {
      clock = f.t;
      await c.ingestFixes([f]);
      const now = c.getSnapshot().snapshot!.autoPaused;
      if (now !== was) flips.push(clock);
      was = now;
    }
    expect(flips).toHaveLength(2); // stopped, then off again
    for (const at of flips) {
      const sent = updates.find((u) => u.at === at);
      expect(sent).toBeDefined();
      expect(sent!.p.pausedAtMs === null).toBe(at === flips[1]);
    }
  });

  it('only runs that count give the route’s best and hill bests: a simulated run on a real route doesn’t', async () => {
    const routeId = await seedRoute('gps');
    const recording = (await listRuns(db, { routeId }))[0];
    const sim = new RunController(deps());
    await sim.startRun({ mode: 'route', routeId, source: 'simulated' });
    await feed(sim, simulateRun(ROUTE, { speed: () => 4, startMs: T0 + 1000, seed: 12 }).fixes); // far faster
    clock += 5000;
    await sim.finish();

    clock = T0 + 86_400_000;
    const c = new RunController(deps());
    await c.startRun({ mode: 'route', routeId, opponent: 'best', source: 'gps' });
    expect((await getRun(db, c.getSnapshot().runId!))?.config.referenceRunId).toBe('rec');
    let hillBest: number | null = null;
    const fixes = simulateRun(ROUTE, { speed: () => 3.1, startMs: clock + 1000, seed: 12 }).fixes;
    for (let i = 0; i < fixes.length; i += 10) {
      await feed(c, fixes.slice(i, i + 10));
      hillBest ??= c.getSnapshot().snapshot?.route?.upcomingClimb?.bestSec ?? null;
    }
    clock += 5000;
    const { summary } = await c.finish();
    expect(summary.route!.previousBestSec).toBeCloseTo(recording.finishSec!, 6);
    const route = (await getRoute(db, routeId))!;
    expect(hillBest).not.toBeNull();
    expect(hillBest).toBeCloseTo(climbBests([recording.summary!.route!.profile], route.climbs)[0]!, 6);
  });
});

// ---- racing a friend's ghost ----

const DAY = 86_400_000;
const LONG = makeRoute('loop', { length: 4000, elevation: twoHills(4000) });
/** Your streets for the Anywhere race: far from Sam's, and longer than his run. */
const ELSEWHERE = makeRoute('outAndBack', { length: 5000, origin: { lat: 40.7128, lon: -74.006 } });

/** Sam's ghost (sent with his own recording of `shape` as its route), placed on `routeIds` that it fits. */
async function samGhost(
  routeIds: string[],
  opts: { id?: string; shape?: typeof ROUTE; speed?: number; autoPause?: boolean; stops?: { atSec: number; durationSec: number }[]; addRoute?: boolean } = {},
) {
  const parsed = parsedGhost(
    ghostText({ shape: opts.shape ?? ROUTE, startMs: T0 - 2 * DAY, seed: 21, speed: opts.speed ?? 3.3, id: opts.id ?? 'sam-run-1', autoPause: opts.autoPause, stops: opts.stops }),
    T0,
  );
  const routes = (await Promise.all(routeIds.map((id) => getRoute(db, id)))).filter((r) => r !== null);
  return addGhost(db, additionFor(parsed, routes, { addRoute: opts.addRoute }), T0 - DAY);
}

/** Saves your gps recording of `shape` as a route; returns its id. */
async function seedRouteOf(shape: typeof ROUTE, id: string): Promise<string> {
  const events = toEvents(simulateRun(shape, { speed: () => 3, startMs: T0 - 3 * DAY, seed: 13 }).fixes);
  const config = { mode: 'record' as const, routeId: null, referenceRunId: null, targetFinishSec: null, primary: 'baseline' as const, checkpointInterval: null, source: 'gps' as const };
  await createActiveRun(db, { id, startedAt: T0 - 3 * DAY, config });
  await appendEvents(db, id, events);
  await completeRun(db, id, RunSession.replay({ mode: 'record' }, events).summary());
  const built = buildRouteFromRecording(events);
  return (await createRouteFromRun(db, { name: 'Long loop', runId: id, geometry: built.geometry, climbs: built.climbs, profileSummary: built.summary })).id;
}

/**
 * Feeds `steps` (fixes, pauses and resumes, in order) from `from` to `to`, as iOS delivers fixes: in small
 * batches, with the clock at each batch's last fix, and a pause or resume tapped at its own time.
 */
async function drive(c: RunController, steps: readonly SessionEvent[], from: number, to: number): Promise<void> {
  let batch: GpsFix[] = [];
  const send = async () => {
    if (batch.length === 0) return;
    clock = batch[batch.length - 1].t;
    await c.ingestFixes(batch);
    batch = [];
  };
  for (let i = from; i < to; i++) {
    const e = steps[i];
    if (e.type === 'fix') {
      batch.push(e.fix);
      if (batch.length === 5) await send();
      continue;
    }
    await send();
    clock = e.t;
    if (e.type === 'pause') await c.pause();
    else if (e.type === 'resume') await c.resume();
  }
  await send();
}

/** Your run's steps: a stop at 300 s with a manual pause inside it, another stop later (auto-paused), and a minute standing at the end. */
function yourSteps(shape: typeof ROUTE, startMs: number): SessionEvent[] {
  const { fixes } = simulateRun(shape, {
    speed: () => 3.1,
    startMs,
    seed: 17,
    stops: [
      { atSec: 300, durationSec: 70 },
      { atSec: 900, durationSec: 40 },
    ],
  });
  const last = fixes[fixes.length - 1];
  const standing = Array.from({ length: 60 }, (_, i) => ({ ...last, t: last.t + (i + 1) * 1000, speed: 0 }));
  const events = toEvents([...fixes, ...standing], { pauses: [{ fromMs: startMs + 305_000, toMs: startMs + 360_000 }] });
  return events.filter((e) => e.type !== 'start' && e.type !== 'finish');
}

interface Raced {
  summary: RunSummary;
  trail: ControllerState['trail'];
  friend: ControllerState['friend'];
  routeName: string | null;
  cuesAfterRecovery: string[];
  payloadsAfterRecovery: LiveActivityPayload[];
  finishedAtCrash: number | null;
}

/** Runs `steps` against what `start` races; with `crashAt`, the app is killed after that step and reopened. */
async function race(start: StartRunOptions, steps: readonly SessionEvent[], crashAt: number | null): Promise<Raced> {
  const payloads: LiveActivityPayload[] = [];
  const watched = () => deps({ liveActivity: { start: () => undefined, update: (p) => payloads.push(p), end: () => undefined } });
  clock = (steps[0] as { fix: GpsFix }).fix.t - 1000;
  let c = new RunController(watched());
  await c.startRun(start);
  const runId = c.getSnapshot().runId!;
  let finishedAtCrash: number | null = null;
  let cuesAfterRecovery: string[] = [];
  if (crashAt === null) {
    await drive(c, steps, 0, steps.length);
  } else {
    await drive(c, steps, 0, crashAt);
    finishedAtCrash = c.getSnapshot().snapshot!.route!.finishedSec;
    // killed: what wasn't written yet is lost; iOS relaunches the app and delivers from there
    calls = [];
    payloads.length = 0;
    c = new RunController(watched());
    expect(await c.recover()).toBe(true);
    const stored = (await getRunEvents(db, runId)).length - 1; // all but the start
    expect(stored).toBeLessThanOrEqual(crashAt);
    await drive(c, steps, stored, steps.length);
    cuesAfterRecovery = calls.filter((x) => x.startsWith('cue:'));
  }
  const state = c.getSnapshot();
  clock = (steps[steps.length - 1] as { fix: GpsFix }).fix.t + 5000;
  const { summary } = await c.finish();
  await deleteRun(db, runId); // so the next race has the same history
  return { summary, trail: state.trail, friend: state.friend, routeName: state.routeName, cuesAfterRecovery, payloadsAfterRecovery: [...payloads], finishedAtCrash };
}

describe('racing a friend’s ghost', () => {
  it('a friend route race starts with no target, even with a saved route target', async () => {
    const routeId = await seedRoute('gps');
    await setTarget(db, routeId, { kind: 'improvementSeconds', seconds: 30 }, 'both');
    await samGhost([routeId]);
    const ghost = (await getGhost(db, 'sam-run-1'))!;
    const placement = ghost.placements[0];
    const length = (await getRoute(db, routeId))!.geometry.length;
    const friend = { ghostId: 'sam-run-1', name: 'Sam', finishSec: placement.finishSec, distance: length, simulated: false };

    const c = new RunController(deps());
    await c.startRun({ mode: 'route', routeId, friendGhostId: 'sam-run-1', source: 'gps' });
    const persisted = (await getRun(db, c.getSnapshot().runId!))!.config;
    expect(persisted).toMatchObject({
      mode: 'route',
      routeId,
      referenceRunId: placement.runId,
      opponent: 'friend',
      targetFinishSec: null,
      negativeSplitPercent: 0,
      primary: 'baseline',
    });
    expect(persisted.friend).toEqual({ friendId: ghost.friendId, ...friend });
    expect(c.getSnapshot().friend).toEqual(friend);
    expect(c.getSnapshot()).toMatchObject({
      mode: 'route',
      opponent: null,
      hasBaselineAndGhost: false,
      targetFinishSec: null,
      referenceFinishSec: placement.finishSec,
      friend,
    });
    await feed(c, secondRun().slice(0, 200));
    expect(c.getSnapshot().snapshot!.route!.ghost).toBeNull();
    expect(c.getSnapshot().snapshot!.route!.baseline).not.toBeNull();
    expect(c.getSnapshot().hasBaselineAndGhost).toBe(false);
    await c.discard();

    // racing your own ghost there still uses the route's target, and names no friend
    const own = new RunController(deps());
    await own.startRun({ mode: 'route', routeId, source: 'gps' });
    expect(own.getSnapshot()).toMatchObject({ friend: null, opponent: 'reference' });
    expect(own.getSnapshot().targetFinishSec).not.toBeNull();
  });

  it('a missing placement refuses with “Sam’s ghost isn’t on this route any more.”', async () => {
    const routeId = await seedRoute('gps');
    await samGhost([]);
    const c = new RunController(deps());
    await expect(c.startRun({ mode: 'route', routeId, friendGhostId: 'sam-run-1', source: 'gps' })).rejects.toThrow(
      'Sam’s ghost isn’t on this route any more.',
    );
    await expect(c.startRun({ mode: 'route', routeId, friendGhostId: 'gone', source: 'gps' })).rejects.toThrow('That ghost is no longer here.');
    await expect(c.startRun({ mode: 'distance', friendGhostId: 'gone', source: 'gps' })).rejects.toThrow('That ghost is no longer here.');
    await expect(c.startRun({ mode: 'distance', source: 'gps' })).rejects.toThrow('Choose a friend’s ghost first.');
    expect(await getActiveRun(db)).toBeNull();
    expect(c.getSnapshot().status).toBe('idle');
  });

  it('a distance race starts, and recovers as a distance race, never a recording', async () => {
    await samGhost([]);
    const ghost = (await getGhost(db, 'sam-run-1'))!;
    const friend = { ghostId: 'sam-run-1', name: 'Sam', finishSec: ghost.anywhere!.finishSec, distance: ghost.anywhere!.distance, simulated: false };
    const c = new RunController(deps());
    await c.startRun({ mode: 'distance', friendGhostId: 'sam-run-1', source: 'gps' });
    expect(c.getSnapshot()).toMatchObject({
      mode: 'distance',
      routeId: null,
      routeName: 'Anywhere vs Sam',
      opponent: null,
      hasBaselineAndGhost: false,
      targetFinishSec: null,
      referenceFinishSec: friend.finishSec,
      friend,
    });
    const stored = (await getRun(db, c.getSnapshot().runId!))!;
    expect(stored.mode).toBe('distance');
    expect(stored.config).toEqual({
      mode: 'distance',
      routeId: null,
      referenceRunId: ghost.homeRunId,
      opponent: 'friend',
      friend: { friendId: ghost.friendId, ...friend },
      targetFinishSec: null,
      primary: 'baseline',
      checkpointInterval: null,
      source: 'gps',
      autoPause: false,
    });
    const far = simulateRun(makeRoute('outAndBack', { length: 2400, origin: { lat: 40.7128, lon: -74.006 } }), {
      speed: () => 3.2,
      startMs: T0 + 1000,
      seed: 5,
    }).fixes;
    await feed(c, far.slice(0, 200));
    const snap = c.getSnapshot().snapshot!;
    expect(snap.mode).toBe('distance');
    expect(snap.route).toMatchObject({ match: 'onRoute', length: friend.distance });

    // killed, and reopened: the same race
    const b = new RunController(deps());
    expect(await b.recover()).toBe(true);
    expect(b.getSnapshot()).toMatchObject({ mode: 'distance', routeName: 'Anywhere vs Sam', friend });
    expect(b.getSnapshot().snapshot!.mode).toBe('distance');
    expect(b.getSnapshot().snapshot!.route!.progress).toBeCloseTo(snap.route!.progress, 6);
    await feed(b, far.slice(200));
    clock += 5000;
    const { runId, summary } = await b.finish();
    expect(summary.route?.completed).toBe(true);
    const done = (await getRun(db, runId))!;
    expect(done).toMatchObject({ mode: 'distance', routeId: null, status: 'completed', finishSec: summary.route!.finishSec, distance: summary.distance });
    expect(raceResult(done)).not.toBeNull();
    // a race by distance isn't a recording waiting for its name
    expect(await getUnsavedRecordingId(db)).toBeNull();
  });

  describe('recovery gives the same race (Review Focus 5)', () => {
    it('on a route: after events 1 and 1200, and after the finish, with manual pauses and auto-pause', async () => {
      await saveSettings(db, { autoPause: true });
      const routeId = await seedRouteOf(LONG, 'long-rec');
      // Sam ran with his own auto-pause on, and stood at a light
      await samGhost([routeId], { shape: LONG, speed: 3.4, autoPause: true, stops: [{ atSec: 500, durationSec: 60 }] });
      const steps = yourSteps(LONG, T0 + 1000);
      expect(steps.length).toBeGreaterThan(1300);
      const start: StartRunOptions = { mode: 'route', routeId, friendGhostId: 'sam-run-1', source: 'gps' };
      const whole = await race(start, steps, null);
      expect(whole.summary.route?.completed).toBe(true);
      expect(whole.friend?.name).toBe('Sam');
      for (const at of [1, 1200, steps.length - 30]) {
        const r = await race(start, steps, at);
        expect(JSON.stringify(r.summary)).toBe(JSON.stringify(whole.summary));
        expect(r.trail).toEqual(whole.trail);
        expect(r.friend).toEqual(whole.friend);
        if (at === steps.length - 30) {
          expect(r.finishedAtCrash).not.toBeNull();
          expect(r.cuesAfterRecovery.join()).not.toMatch(/routeComplete/);
        }
        expect(r.payloadsAfterRecovery.length).toBeGreaterThan(0);
        expect(r.payloadsAfterRecovery.every((p) => p.comparisonLabel === 'SAM')).toBe(true);
      }
    });

    it('Anywhere: after events 1 and 1200, and killed after the crossing but before Finish', async () => {
      await saveSettings(db, { autoPause: true });
      await samGhost([], { shape: LONG, speed: 3.4, autoPause: true, stops: [{ atSec: 500, durationSec: 60 }] });
      const steps = yourSteps(ELSEWHERE, T0 + 1000);
      const start: StartRunOptions = { mode: 'distance', friendGhostId: 'sam-run-1', source: 'gps' };
      const whole = await race(start, steps, null);
      expect(whole.routeName).toBe('Anywhere vs Sam');
      expect(whole.summary.route?.completed).toBe(true);
      // the crossing, in step order
      const crossing = whole.summary.route!.finishSec!;
      const afterCrossing = steps.findIndex((e) => e.type === 'fix' && (e.fix.t - (T0 + 1000)) / 1000 > crossing + 200);
      expect(afterCrossing).toBeGreaterThan(1200);
      for (const at of [1, 1200, afterCrossing]) {
        const r = await race(start, steps, at);
        expect(JSON.stringify(r.summary)).toBe(JSON.stringify(whole.summary));
        expect(r.trail).toEqual(whole.trail);
        expect(r.routeName).toBe('Anywhere vs Sam');
        if (at === afterCrossing) {
          // recovered frozen: the race was already over
          expect(r.finishedAtCrash).toBeCloseTo(crossing, 6);
          expect(r.cuesAfterRecovery.join()).not.toMatch(/routeComplete/);
        }
        expect(r.payloadsAfterRecovery.every((p) => p.comparisonLabel === 'SAM' && p.routeName === 'Anywhere vs Sam')).toBe(true);
      }
    });
  });

  it('the auto-reference: your first completed GPS run on a route made from a ghost becomes its reference; a simulated one doesn’t', async () => {
    const { newRouteId } = await samGhost([], { addRoute: true });
    const routeId = newRouteId!;
    const placement = (await getRoute(db, routeId))!.baselineRunId;
    const run = (seed: number) => simulateRun(ROUTE, { speed: () => 3.1, startMs: clock + 1000, seed }).fixes;

    // the route's reference is Sam's: racing it is a race against Sam
    const sim = new RunController(deps());
    await sim.startRun({ mode: 'route', routeId, source: 'simulated' });
    expect(sim.getSnapshot().friend?.name).toBe('Sam');
    await feed(sim, run(31));
    clock += 5000;
    await sim.finish();
    expect((await getRoute(db, routeId))!.referenceRunId).toBe(placement);

    // a GPS run that stops short doesn't either
    const short = new RunController(deps());
    await short.startRun({ mode: 'route', routeId, source: 'gps' });
    await feed(short, run(32).slice(0, 100));
    clock += 5000;
    await short.finish();
    expect((await getRoute(db, routeId))!.referenceRunId).toBe(placement);

    const gps = new RunController(deps());
    await gps.startRun({ mode: 'route', routeId, source: 'gps' });
    await feed(gps, run(33));
    clock += 5000;
    const { runId, summary } = await gps.finish();
    expect(summary.route?.completed).toBe(true);
    const after = (await getRoute(db, routeId))!;
    expect(after.referenceRunId).toBe(runId);
    expect(after.baselineRunId).toBe(placement); // the original run stays Sam's

    // from then on "Reference" is your own ghost, and a later run doesn't replace it
    clock += DAY;
    const next = new RunController(deps());
    await next.startRun({ mode: 'route', routeId, source: 'gps' });
    expect(next.getSnapshot().friend).toBeNull();
    await feed(next, run(34));
    clock += 5000;
    await next.finish();
    expect((await getRoute(db, routeId))!.referenceRunId).toBe(runId);
  });

  it('hill bests and the route best ignore friend rows', async () => {
    const routeId = await seedRoute('gps');
    // Sam is far faster, on the hills too
    await samGhost([routeId], { speed: 4.5 });
    const recording = (await listRuns(db, { routeId }))[0];
    const c = new RunController(deps());
    await c.startRun({ mode: 'route', routeId, source: 'gps' });
    let hillBest: number | null = null;
    const fixes = secondRun();
    for (let i = 0; i < fixes.length; i += 10) {
      await feed(c, fixes.slice(i, i + 10));
      hillBest ??= c.getSnapshot().snapshot?.route?.upcomingClimb?.bestSec ?? null;
    }
    expect(c.getSnapshot().snapshot!.route!.previousBestSec).toBeCloseTo(recording.finishSec!, 6);
    const route = (await getRoute(db, routeId))!;
    expect(hillBest).toBeCloseTo(climbBests([recording.summary!.route!.profile], route.climbs)[0]!, 6);
  });

  it('cue options name the friend', () => {
    expect(cueOptions(DEFAULT_SETTINGS, 'Sam').opponentName).toBe('Sam');
    expect(cueOptions(DEFAULT_SETTINGS)).not.toHaveProperty('opponentName');
  });
});
