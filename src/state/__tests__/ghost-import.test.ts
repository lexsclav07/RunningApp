/** @jest-environment node */
/// <reference types="node" />
/**
 * Import: what a ghost file offers here (planImport), and adding it (commitImport). Sam's run and your
 * routes are simulated separately on the same streets, as on two phones.
 */
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { RunSession, buildRouteFromRecording, makeRoute, simulateRun, toEvents, type SimRoutePoint } from '@/core';
import {
  appendEvents,
  completeRun,
  createActiveRun,
  createRouteFromRun,
  getRoute,
  insertRouteRecord,
  listGhosts,
  routeGain,
  type PersistedRunConfig,
  type SqlDb,
} from '@/data';
import { ghostText } from '@/data/testing/ghost-fixtures';
import { openNodeDb } from '@/data/testing/node-sqlite';

import { commitImport, matchGhostToRoutes, planImport, type ImportPlan } from '../ghost-import';

const DAY = 86_400_000;
/** In the past, as every time in a ghost file must be. */
const T0 = Math.floor((Date.now() - 30 * DAY) / DAY) * DAY + 7 * 3600_000;
const LOOP = makeRoute('loop', { length: 2000 });
const RECORD: PersistedRunConfig = { mode: 'record', routeId: null, referenceRunId: null, targetFinishSec: null, primary: 'baseline', checkpointInterval: null, source: 'gps' };

let dir: string;
let db: SqlDb;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ghostpace-import-'));
  db = await openNodeDb(join(dir, 'test.db'));
});

afterEach(async () => {
  await db.closeAsync();
  rmSync(dir, { recursive: true, force: true });
});

/** Your recording of `shape`, saved as a route; returns the route id. */
async function yourRoute(shape: SimRoutePoint[], id: string, opts: { isSample?: boolean; name?: string; seed?: number } = {}): Promise<string> {
  const startMs = T0 - 10 * DAY;
  const events = toEvents(simulateRun(shape, { speed: () => 2.8, startMs, seed: opts.seed ?? 11 }).fixes);
  await createActiveRun(db, { id, startedAt: startMs, config: RECORD, isSample: opts.isSample });
  await appendEvents(db, id, events);
  await completeRun(db, id, RunSession.replay({ mode: 'record' }, events).summary());
  const built = buildRouteFromRecording(events);
  const route = await createRouteFromRun(db, {
    name: opts.name ?? id,
    runId: id,
    geometry: built.geometry,
    climbs: built.climbs,
    profileSummary: built.summary,
    isSample: opts.isSample,
  });
  return route.id;
}

/** Sam's file of a run on `shape`. */
const samFile = (shape: SimRoutePoint[], o: Partial<Parameters<typeof ghostText>[0]> = {}) =>
  ghostText({ shape, startMs: T0, seed: 21, speed: 3.4, ...o });

async function counts(): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const t of ['runs', 'routes', 'friends', 'run_fixes', 'run_markers']) {
    out[t] = (await db.getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM ${t}`))!.n;
  }
  return out;
}

function ready(plan: ImportPlan): Extract<ImportPlan, { kind: 'ready' }> {
  if (plan.kind !== 'ready') throw new Error(`not ready: ${JSON.stringify(plan)}`);
  return plan;
}

/** The middle of a straight street, `fromM` from its start and `toEndM` before its end (points ≈ 2 m apart). */
const slice = (pts: SimRoutePoint[], fromM: number, toEndM = 0) => pts.slice(Math.round(fromM / 2), pts.length - Math.round(toEndM / 2));
/** A closed loop restarted `m` metres further round. */
const rotate = (pts: SimRoutePoint[], m: number) => {
  const k = Math.round(m / 2);
  return [...pts.slice(k), ...pts.slice(1, k + 1)];
};

describe('planImport', () => {
  it('matching picks the routes it fits, nearest start first, and checks only likely ones', async () => {
    const riverside = await yourRoute(LOOP, 'riverside', { name: 'Riverside Loop' });
    const again = await yourRoute(LOOP, 'again', { name: 'Riverside again', seed: 12 });
    await yourRoute(LOOP, 'sample', { isSample: true, name: 'Sample · Loop' });
    // starts more than 150 m away
    await yourRoute(makeRoute('loop', { length: 2000, origin: { lat: 51.51, lon: -0.1 } }), 'far');
    // starts at the same corner, but is far longer than Sam's run
    await yourRoute(makeRoute('loop', { length: 2600 }), 'longer');
    // starts at the same corner and is short enough to check, but goes elsewhere
    const other = await yourRoute(makeRoute('outAndBack', { length: 1800 }), 'other');

    let checked = 0;
    const plan = ready(
      await planImport(db, samFile(LOOP), async () => {
        checked++;
      }),
    );
    expect(checked).toBe(3); // riverside, again and other
    expect(plan.fits.map((f) => f.routeId).sort()).toEqual([again, riverside].sort());
    expect(plan.fits.map((f) => f.routeId)).not.toContain(other);
    const fit = plan.fits.find((f) => f.routeId === riverside)!;
    expect(fit.routeName).toBe('Riverside Loop');
    expect(fit.summary.route?.completed).toBe(true);
    expect(fit.finishSec).toBe(fit.summary.route!.finishSec);
    expect(plan.canAddRoute).toBe(false); // a route of yours fits
    expect(plan.anywhere).toEqual({ distance: expect.any(Number), finishSec: expect.any(Number) });
    expect(plan.existing).toBeNull();
    expect(plan.parsed.ghost.sender).toBe('Sam');
  });

  it('says whose ghost it is before checking your routes, and can leave routes out', async () => {
    const riverside = await yourRoute(LOOP, 'riverside', { name: 'Riverside Loop' });
    const order: string[] = [];
    const plan = ready(
      await planImport(
        db,
        samFile(LOOP),
        async () => void order.push('route'),
        (parsed) => order.push(`parsed ${parsed.ghost.sender}`),
      ),
    );
    expect(order).toEqual(['parsed Sam', 'route']);
    // the ghost page checks only the routes it isn't on yet
    expect(await matchGhostToRoutes(db, plan.parsed.ghost, undefined, undefined, new Set([riverside]))).toEqual([]);
    expect((await matchGhostToRoutes(db, plan.parsed.ghost)).map((f) => f.routeId)).toEqual([riverside]);
    // never for your own run
    const parsedOwn: string[] = [];
    // (the recording that made Riverside Loop, sent back to you)
    expect(await planImport(db, samFile(LOOP, { id: 'riverside' }), undefined, (p) => parsedOwn.push(p.ghost.run.id))).toEqual({ kind: 'own', runId: 'riverside' });
    expect(parsedOwn).toEqual([]);
  });

  it('checks at most the 20 routes with the nearest start', async () => {
    const base = await yourRoute(makeRoute('outAndBack', { length: 600 }), 'base');
    const route = (await getRoute(db, base))!;
    for (let i = 0; i < 22; i++) {
      await insertRouteRecord(db, { ...route, id: `copy-${i}`, name: `Copy ${i}`, elevationGain: routeGain(route.geometry) });
    }
    let checked = 0;
    const parsed = ready(await planImport(db, samFile(makeRoute('loop', { length: 600 })))).parsed;
    const fits = await matchGhostToRoutes(db, parsed.ghost, async () => {
      checked++;
    });
    expect(checked).toBe(20);
    expect(fits).toEqual([]);
  }, 30_000);

  it('nothing is stored while planning', async () => {
    await yourRoute(LOOP, 'riverside');
    const before = await counts();
    ready(await planImport(db, samFile(LOOP)));
    ready(await planImport(db, samFile(LOOP, { routeName: null })));
    await planImport(db, 'not a ghost');
    expect(await counts()).toEqual(before);
  });

  it('offers their route and Anywhere when no route of yours fits, Anywhere alone without a route', async () => {
    const plan = ready(await planImport(db, samFile(LOOP)));
    expect(plan.fits).toEqual([]);
    expect(plan.canAddRoute).toBe(true);
    expect(plan.anywhere!.distance).toBeGreaterThan(1900);
    expect(plan.timeNote).toBeNull();

    const bare = ready(await planImport(db, samFile(LOOP, { routeName: null })));
    expect(bare.canAddRoute).toBe(false);
    expect(bare.anywhere).not.toBeNull();
  });

  it('a 250 m run with nothing to offer is too short to race', async () => {
    const plan = await planImport(db, samFile(makeRoute('straight', { length: 250 }), { routeName: null }));
    expect(plan).toEqual({ kind: 'error', error: 'tooShort', distance: expect.any(Number) });
    expect(Math.abs((plan as { distance: number }).distance - 250)).toBeLessThan(25);
  });

  it('refuses what isn’t a ghost, and knows your own run', async () => {
    expect(await planImport(db, '')).toEqual({ kind: 'error', error: 'damaged' });
    expect(await planImport(db, '{"hello":1}')).toEqual({ kind: 'error', error: 'notGhost' });
    expect(await planImport(db, JSON.stringify({ format: 'ghostpace.ghost', version: 2 }))).toEqual({ kind: 'error', error: 'newer' });
    await yourRoute(LOOP, 'mine');
    // Ghost Pace is in your own share sheet: a file of your own run comes back to you
    expect(await planImport(db, samFile(LOOP, { id: 'mine', sender: 'Lex' }))).toEqual({ kind: 'own', runId: 'mine' });
  });

  it('a start ±25 or ±50 m from yours: the note explains a time that differs (Review Focus 1)', async () => {
    const note = /^Measured on your route\. Sam’s own time was \d+:\d\d\.$/;
    // the time on your route is Sam's clock where he crosses your finish: on a straight street a start
    // offset alone leaves it as his own, so nothing needs explaining
    const street = makeRoute('straight', { length: 3600 });
    await yourRoute(slice(street, 300, 300), 'street', { name: 'High Street' });
    for (const offset of [0, 25, -25, 50, -50]) {
      const plan = ready(await planImport(db, samFile(slice(street, 300 + offset, 300), { id: `st${offset < 0 ? 'm' : 'p'}${Math.abs(offset)}` })));
      expect(plan.fits.map((f) => f.routeName)).toEqual(['High Street']);
      expect(Math.abs(plan.fits[0].finishSec - plan.parsed.ghost.run.finishSec)).toBeLessThan(2);
      expect(plan.timeNote).toBeNull();
      // with a cool-down as long as the offset past your finish, his own time is longer than yours to measure
      const on = ready(await planImport(db, samFile(slice(street, 300 + offset, 300 - Math.max(25, Math.abs(offset))), { id: `cd${offset < 0 ? 'm' : 'p'}${Math.abs(offset)}` })));
      expect(on.fits).toHaveLength(1);
      expect(on.parsed.ghost.run.finishSec - on.fits[0].finishSec).toBeGreaterThan(5);
      expect(on.timeNote).toMatch(note);
    }
  }, 60_000);

  it('on a loop a start offset moves the finish too: after yours it fits with the note, before yours it doesn’t', async () => {
    const loopRoute = await yourRoute(LOOP, 'loop', { name: 'Riverside Loop' });
    for (const offset of [25, 50]) {
      const after = ready(await planImport(db, samFile(rotate(LOOP, offset), { id: `after${offset}` })));
      expect(after.fits.map((f) => f.routeId)).toEqual([loopRoute]);
      const gain = after.parsed.ghost.run.finishSec - after.fits[0].finishSec;
      expect(gain).toBeGreaterThan(offset / 3.4 - 4);
      expect(gain).toBeLessThan(offset / 3.4 + 4);
      expect(after.timeNote).toMatch(/^Measured on your route\. Sam’s own time was /);
      // Sam's lap ends short of your finish: his route is offered instead
      const before = ready(await planImport(db, samFile(rotate(LOOP, 2000 - offset), { id: `before${offset}` })));
      expect(before.fits).toEqual([]);
      expect(before.canAddRoute).toBe(true);
    }
  }, 60_000);
});

describe('commitImport', () => {
  it('adds the ghost with a placement on every route it fits, whichever button', async () => {
    const riverside = await yourRoute(LOOP, 'riverside', { name: 'Riverside Loop' });
    const plan = ready(await planImport(db, samFile(LOOP)));
    expect(await commitImport(db, plan, { kind: 'route', routeId: riverside })).toEqual({ ghostId: 'sam-run-1', routeId: riverside });
    const [ghost] = await listGhosts(db);
    expect(ghost).toMatchObject({ ghostId: 'sam-run-1', friendName: 'Sam', routeName: 'Canal Path' });
    expect(ghost.placements.map((p) => p.routeId)).toEqual([riverside]);
    expect(ghost.placements[0].finishSec).toBeCloseTo(plan.fits[0].finishSec, 6);
  });

  it('Add, Anywhere and Add as a Route', async () => {
    const add = ready(await planImport(db, samFile(LOOP, { id: 'a' })));
    expect(await commitImport(db, add, { kind: 'add' })).toEqual({ ghostId: 'a', routeId: null });
    const anywhere = ready(await planImport(db, samFile(LOOP, { id: 'b' })));
    expect(await commitImport(db, anywhere, { kind: 'anywhere' })).toEqual({ ghostId: 'b', routeId: null });

    const plan = ready(await planImport(db, samFile(LOOP, { id: 'c' })));
    const made = await commitImport(db, plan, { kind: 'addRoute' });
    expect(made.ghostId).toBe('c');
    const route = (await getRoute(db, made.routeId!))!;
    expect(route).toMatchObject({ name: 'Canal Path', target: null, comparisonMode: 'both', isSample: false });
    expect(route.geometry).toEqual(plan.parsed.ghost.route!.geometry);
    expect((await listGhosts(db)).find((g) => g.ghostId === 'c')!.placements.map((p) => p.runId)).toEqual([route.baselineRunId]);

    // a button the plan didn't offer is refused
    const bare = ready(await planImport(db, samFile(LOOP, { id: 'd', routeName: null })));
    await expect(commitImport(db, bare, { kind: 'addRoute' })).rejects.toThrow();
    expect(bare.fits.map((f) => f.routeId)).toEqual([made.routeId]); // the route made from c fits d
    await expect(commitImport(db, bare, { kind: 'route', routeId: 'elsewhere' })).rejects.toThrow();
  });

  it('the same file twice, from Mail then AirDrop, adds nothing (Review Focus 4)', async () => {
    const riverside = await yourRoute(LOOP, 'riverside');
    const text = samFile(LOOP);
    await commitImport(db, ready(await planImport(db, text)), { kind: 'route', routeId: riverside });
    const once = await counts();

    const again = ready(await planImport(db, text));
    expect(again.existing).toMatchObject({ ghostId: 'sam-run-1', friendName: 'Sam' });
    expect(again.existing!.placements.map((p) => p.routeId)).toEqual([riverside]);
    await commitImport(db, again, { kind: 'route', routeId: riverside });
    await commitImport(db, again, { kind: 'add' });
    await commitImport(db, again, { kind: 'anywhere' });
    expect(await counts()).toEqual(once);
    expect(await listGhosts(db)).toHaveLength(1);
  });

  it('a different run sent under the id of a ghost already here is damaged; the same run under a new name is that ghost', async () => {
    await commitImport(db, ready(await planImport(db, samFile(LOOP))), { kind: 'add' });
    await yourRoute(LOOP, 'riverside');
    const before = await counts();
    // Alex, who has Sam's file too, sends his own faster run under Sam's ghost id
    const forged = samFile(LOOP, { sender: 'Alex', seed: 31, speed: 4.2 });
    expect(await planImport(db, forged)).toEqual({ kind: 'error', error: 'damaged' });
    // Sam sends the same run again after changing his name: it is the ghost already here
    const renamed = ready(await planImport(db, samFile(LOOP, { sender: 'Samuel' })));
    expect(renamed.existing).toMatchObject({ ghostId: 'sam-run-1', friendName: 'Sam' });
    expect(await counts()).toEqual(before);
  });

  it('a route you recorded since gets a placement when you race it from the ghost again', async () => {
    const text = samFile(LOOP);
    await commitImport(db, ready(await planImport(db, text)), { kind: 'add' });
    const riverside = await yourRoute(LOOP, 'riverside');
    const again = ready(await planImport(db, text));
    expect(again.existing!.placements).toEqual([]);
    expect(again.fits.map((f) => f.routeId)).toEqual([riverside]);
    await commitImport(db, again, { kind: 'route', routeId: riverside });
    expect((await listGhosts(db))[0].placements.map((p) => p.routeId)).toEqual([riverside]);
  });
});
