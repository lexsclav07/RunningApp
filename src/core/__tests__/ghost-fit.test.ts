/** @jest-environment node */
/// <reference types="node" />
/**
 * The fit rule: when a friend's run counts as a run of your route. Your route and the friend's run are
 * simulated separately on the same streets (other GPS noise, speed and day), as on two phones.
 */
import { describe, expect, it } from '@jest/globals';

import { cumulativeDistances, haversine, makeProjection } from '../geo';
import { ANYWHERE_MIN_M, fitGhostToRoute, GHOST_FIT, type GhostFit } from '../ghost-fit';
import { buildRouteFromRecording } from '../route-builder';
import { toEvents } from '../sim/events';
import { makeRoute, twoHills, type SimRouteKind, type SimRoutePoint } from '../sim/routes';
import { simulateRun, type SimulatedRun, type SimulateRunOptions } from '../sim/trace';
import type { RouteGeometry, RoutePoint, SessionEvent } from '../types';

const T0 = Date.UTC(2026, 11, 1, 7, 0, 0);
const DAY = 86_400_000;
type Speed = SimulateRunOptions['speed'];
const SAM: Speed = (d, g) => 3.2 + 0.2 * Math.sin(d / 90) - 5 * Math.max(0, g);
const YOU_REC: Speed = () => 2.7;

const pathLength = (pts: SimRoutePoint[]) => cumulativeDistances(pts).at(-1)!;
/** Seconds after the first fix at which the simulated runner reaches true path distance d. */
function reachSec(sim: SimulatedRun, d: number): number {
  let lo = 0;
  let hi = 48 * 3600;
  for (let k = 0; k < 60; k++) {
    const mid = (lo + hi) / 2;
    if (sim.truthAtSec(mid) < d) lo = mid;
    else hi = mid;
  }
  return hi;
}
/** The points from `fromM` along the path to `toEndM` before its end (points are ≈ 2 m apart). */
const slice = (pts: SimRoutePoint[], fromM: number, toEndM = 0) => pts.slice(Math.round(fromM / 2), pts.length - Math.round(toEndM / 2));
/** A closed loop restarted `m` metres further round. */
const rotate = (pts: SimRoutePoint[], m: number) => {
  const k = Math.round(m / 2);
  return [...pts.slice(k), ...pts.slice(1, k + 1)];
};
/** Your route: a recording of `pts`, as the app saves it. */
const yourRoute = (pts: SimRoutePoint[], seed: number) =>
  buildRouteFromRecording(toEvents(simulateRun(pts, { speed: YOU_REC, startMs: T0, noiseM: 3, seed }).fixes));
/** Sam's run along `pts`, as the events in his file. */
const samRun = (pts: SimRoutePoint[], seed: number, extra: Partial<SimulateRunOptions> = {}) =>
  simulateRun(pts, { speed: SAM, startMs: T0 + 7 * DAY, noiseM: 3, seed, ...extra });
const samEvents = (pts: SimRoutePoint[], seed: number, extra: Partial<SimulateRunOptions> = {}) => toEvents(samRun(pts, seed, extra).fixes);
/** A straight line of points ≈ 2 m apart between two local-metre positions. */
function line(p: ReturnType<typeof makeProjection>, from: { x: number; y: number }, to: { x: number; y: number }): SimRoutePoint[] {
  const n = Math.max(1, Math.round(Math.hypot(to.x - from.x, to.y - from.y) / 2));
  return Array.from({ length: n + 1 }, (_, i) => ({ ...p.toLatLon(from.x + ((to.x - from.x) * i) / n, from.y + ((to.y - from.y) * i) / n), ele: null }));
}
const reason = (f: GhostFit) => (f.fits ? 'fits' : f.reason);

const SHAPES: { kind: SimRouteKind; length: number }[] = [
  { kind: 'loop', length: 3000 },
  { kind: 'outAndBack', length: 2000 },
  { kind: 'figureEight', length: 2400 },
  { kind: 'hairpin', length: 1500 },
  { kind: 'straight', length: 5000 },
];

describe('fitGhostToRoute', () => {
  it('has the limits of the spec', () => {
    expect(GHOST_FIT).toEqual({ maxOffRouteSec: 60, maxLeadInM: 100, maxSpeed: 7 });
    expect(ANYWHERE_MIN_M).toBe(400);
  });

  it('the 25 same-route cases fit within 2 s', () => {
    for (const { kind, length } of SHAPES) {
      const pts = makeRoute(kind, { length, elevation: twoHills(length) });
      for (const seed of [1, 2, 3, 4, 5]) {
        const mine = yourRoute(pts, 300 + seed);
        const sam = samRun(pts, 200 + seed);
        const fit = fitGhostToRoute(mine, toEvents(sam.fixes), { autoPause: false });
        if (!fit.fits) throw new Error(`${kind} seed ${seed}: ${fit.reason}`);
        expect(Math.abs(fit.finishSec - reachSec(sam, pathLength(pts)))).toBeLessThanOrEqual(2);
        expect(fit.summary.route!.completed).toBe(true);
        expect(fit.summary.route!.finishSec).toBe(fit.finishSec);
        expect(fit.profile.d.at(-1)).toBe(mine.geometry.length);
      }
    }
  });

  describe('runs that complete a loop but did not run it', () => {
    const loop = makeRoute('loop', { length: 3000 });
    const mine = yourRoute(loop, 41);
    const fit = (events: SessionEvent[]) => fitGhostToRoute(mine, events, { autoPause: false });

    it('a loop run backwards does not fit', () => {
      expect(reason(fit(samEvents([...loop].reverse(), 54)))).toBe('offRoute');
    });

    it('half the loop and back does not fit', () => {
      expect(reason(fit(samEvents([...loop.slice(0, 751), ...loop.slice(0, 750).reverse()], 55)))).toBe('offRoute');
    });

    it('a 488 m shortcut does not fit', () => {
      // leaves at the middle of the east side, crosses the loop, rejoins at the middle of the west side
      const p = makeProjection(loop[0]);
      const xy = loop.map((q) => p.toXY(q));
      const iEast = xy.findIndex((q, i) => i > 0 && q.y >= 249 && q.x > 400);
      const iWest = xy.findIndex((q, i) => i > iEast && q.y <= 251 && q.x < -400);
      const across = line(p, { x: xy[iEast].x - 2, y: 250 }, { x: xy[iWest].x + 2, y: 250 });
      const path = [...loop.slice(0, iEast + 1), ...across, ...loop.slice(iWest)];
      expect(pathLength(loop) - pathLength(path)).toBeCloseTo(488, -1);
      expect(reason(fit(samEvents(path, 58)))).toBe('offRoute');
    });

    it('a loop that starts 20 m further round than yours does not fit', () => {
      const rotated = yourRoute(rotate(loop, 20), 33);
      expect(reason(fitGhostToRoute(rotated, samEvents(loop, 31), { autoPause: false }))).toBe('notCompleted');
    });
  });

  it('start offsets up to the lead-in limit fit', () => {
    // your route is the middle 3000 m of a 3600 m street; Sam starts `offset` m after your start
    // (negative: before it) and runs to your finish
    const street = makeRoute('straight', { length: 3600 });
    const mine = yourRoute(slice(street, 300, 300), 81);
    const fitFrom = (offset: number, extra: Partial<SimulateRunOptions> = {}) =>
      fitGhostToRoute(mine, samEvents(slice(street, 300 + offset, 300), 90, extra), { autoPause: false });
    for (const offset of [0, 25, -25, 50, -50, 80, -80]) {
      const f = fitFrom(offset);
      if (!f.fits) throw new Error(`offset ${offset}: ${f.reason}`);
      // starting late shortens Sam's time by about offset ÷ speed
      const onTime = fitFrom(0) as Extract<GhostFit, { fits: true }>;
      expect(Math.abs(onTime.finishSec - f.finishSec - offset / 3.2)).toBeLessThan(15);
    }
    expect(reason(fitFrom(-150))).toBe('lateStart');
    expect(reason(fitFrom(-300))).toBe('lateStart');
    // waiting 30 s for GPS at the start with the clock running is a lead-in of 0 m: it fits, as Sam ran it
    const standing = fitFrom(0, { stops: [{ atSec: 0, durationSec: 30 }] });
    expect(reason(standing)).toBe('fits');
    expect((standing as Extract<GhostFit, { fits: true }>).finishSec - (fitFrom(0) as Extract<GhostFit, { fits: true }>).finishSec).toBeCloseTo(30, -1);
  });

  it('GPS gaps of 20–180 s fit', () => {
    const loop = makeRoute('loop', { length: 3000 });
    const mine = yourRoute(loop, 41);
    for (const gap of [20, 60, 120, 180]) {
      const sam = samRun(loop, 60 + gap, { gaps: [{ fromSec: 300, toSec: 300 + gap }] });
      const f = fitGhostToRoute(mine, toEvents(sam.fixes), { autoPause: false });
      if (!f.fits) throw new Error(`gap ${gap} s: ${f.reason}`);
      expect(f.summary.route!.offRouteSec).toBe(0);
      expect(Math.abs(f.finishSec - reachSec(sam, pathLength(loop)))).toBeLessThan(3);
    }
  });

  it('a cool-down after the finish fits, and a 1 km warm-up before the start does not', () => {
    const loop = makeRoute('loop', { length: 3000 });
    const mine = yourRoute(loop, 41);
    const p = makeProjection(loop[0]);
    const end = p.toXY(loop[loop.length - 1]);
    const coolDown = line(p, end, { x: end.x, y: end.y - 500 });
    const cool = samRun([...loop, ...coolDown.slice(1)], 91);
    const f = fitGhostToRoute(mine, toEvents(cool.fixes), { autoPause: false });
    if (!f.fits) throw new Error(`cool-down: ${f.reason}`);
    // the race freezes at the crossing: the walk home is not part of Sam's time
    expect(Math.abs(f.finishSec - reachSec(cool, pathLength(loop)))).toBeLessThan(3);
    const warmUp = line(p, { x: end.x, y: end.y - 1000 }, end);
    expect(reason(fitGhostToRoute(mine, samEvents([...warmUp, ...loop.slice(1)], 92), { autoPause: false }))).toBe('lateStart');
  });

  it('a forged run faster than 7 m/s does not fit', () => {
    const loop = makeRoute('loop', { length: 3000 });
    const mine = yourRoute(loop, 41);
    // an honest run's events with every time squeezed 2.5×: 8 m/s, and every check before tooFast passes
    const honest = samEvents(loop, 93);
    const t0 = (honest[0] as { t: number }).t;
    const squeeze = (t: number) => t0 + Math.round((t - t0) / 2.5);
    const forged: SessionEvent[] = honest.map((e) =>
      e.type === 'fix'
        ? { type: 'fix', fix: { ...e.fix, t: squeeze(e.fix.t), speed: e.fix.speed === null ? null : e.fix.speed * 2.5 } }
        : { ...e, t: squeeze(e.t) },
    );
    expect(reason(fitGhostToRoute(mine, forged, { autoPause: false }))).toBe('tooFast');
    expect(reason(fitGhostToRoute(mine, toEvents(simulateRun(loop, { speed: () => 8, startMs: T0, noiseM: 3, seed: 94 }).fixes), { autoPause: false }))).toBe('tooFast');
  });

  it('a run elsewhere does not complete', () => {
    const loop = makeRoute('loop', { length: 3000 });
    const elsewhere = makeRoute('loop', { length: 3000, origin: { lat: 48.85, lon: 2.35 } });
    expect(reason(fitGhostToRoute(yourRoute(loop, 41), samEvents(elsewhere, 95), { autoPause: false }))).toBe('notCompleted');
  });

  it('the fit summary records leadInM', () => {
    const street = makeRoute('straight', { length: 3600 });
    const mine = yourRoute(slice(street, 300, 300), 81);
    const early = fitGhostToRoute(mine, samEvents(slice(street, 300 - 80, 300), 90), { autoPause: false });
    const late = fitGhostToRoute(mine, samEvents(slice(street, 300 + 80, 300), 90), { autoPause: false });
    if (!early.fits || !late.fits) throw new Error('both should fit');
    // 80 m before the start, the first reading on the route comes about 35 m out (the off-route limit)
    expect(early.summary.route!.leadInM).toBeGreaterThan(30);
    expect(early.summary.route!.leadInM).toBeLessThan(80);
    // starting 80 m in, the first reading is at about 80 m with nothing run before it
    expect(late.summary.route!.leadInM).toBeCloseTo(-80, -1);
  });

  it('uses the run’s own auto-pause setting', () => {
    const loop = makeRoute('loop', { length: 3000 });
    const mine = yourRoute(loop, 41);
    const events = samEvents(loop, 96, { stops: [{ atSec: 300, durationSec: 60 }] });
    const on = fitGhostToRoute(mine, events, { autoPause: true });
    const off = fitGhostToRoute(mine, events, { autoPause: false });
    if (!on.fits || !off.fits) throw new Error('both should fit');
    expect(off.finishSec - on.finishSec).toBeGreaterThan(40);
  });

  describe('a run that would keep the matcher searching a long way gives up instead of hanging', () => {
    // A hostile file controls both its run and its own route. Each fix costs the route segments in the
    // matcher's window, which a long gap widens to the whole route, and densely spaced points fill.
    it('a whole-route window: 50,000 points, then 10,000 fixes off route after a 40 h pause', () => {
      const route = { geometry: straightRoute(50_000, 5), climbs: [] };
      const fit = fitGhostToRoute(route, offRouteAfterPause(10_000), { autoPause: false });
      expect(reason(fit)).toBe('offRoute');
    });

    it('points 1 cm apart: 20,000 fixes along a 500 m route', () => {
      const geometry = straightRoute(50_000, 0.01);
      const events: SessionEvent[] = [{ type: 'start', t: T0 }];
      for (let i = 0; i < 20_000; i++) events.push({ type: 'fix', fix: fixAt(T0 + 10 * (i + 1), i * 0.02, 0) });
      events.push({ type: 'finish', t: T0 + 10 * 20_001 });
      expect(reason(fitGhostToRoute({ geometry, climbs: [] }, events, { autoPause: false }))).toBe('offRoute');
    });
  });
});

/** North of (10° N, 20° E) by `north` m and east by `east` m (a fix with 5 m accuracy). */
function fixAt(t: number, north: number, east: number) {
  return { t, lat: 10 + north / 111_195, lon: 20 + east / 109_500, hAcc: 5, alt: null, vAcc: null, speed: null, course: null };
}

/** A straight route north from (10° N, 20° E): `n` points `stepM` apart, d measured as the parser checks it. */
function straightRoute(n: number, stepM: number): RouteGeometry {
  const points: RoutePoint[] = [];
  for (let i = 0; i < n; i++) {
    const p = { lat: 10 + (i * stepM) / 111_195, lon: 20, ele: null, d: 0 };
    p.d = i === 0 ? 0 : points[i - 1].d + haversine(points[i - 1], p);
    points.push(p);
  }
  return { points, length: points[n - 1].d, isLoop: false, elevationReliable: false };
}

/** A minute along the start of straightRoute, a 40 h pause, then `n` standing fixes 10 ms apart, 500 m off route. */
function offRouteAfterPause(n: number): SessionEvent[] {
  const events: SessionEvent[] = [{ type: 'start', t: T0 }];
  for (let i = 1; i <= 60; i++) events.push({ type: 'fix', fix: fixAt(T0 + 1000 * i, 3.3 * i, 0) });
  events.push({ type: 'pause', t: T0 + 60_500 });
  const resume = T0 + 40 * 3600_000;
  events.push({ type: 'resume', t: resume });
  for (let i = 1; i <= n; i++) events.push({ type: 'fix', fix: fixAt(resume + 10 * i, 200, 500) });
  events.push({ type: 'finish', t: resume + 10 * (n + 1) });
  return events;
}
