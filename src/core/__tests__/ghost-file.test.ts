/** @jest-environment node */
/// <reference types="node" />
/**
 * The ghost file: one run sent to a friend. A file is hostile until checked, so each check of the spec's
 * validation table has a test, and the first failure decides the message.
 */
import { describe, expect, it } from '@jest/globals';

import { detectClimbs } from '../elevation';
import {
  GHOST_FORMAT,
  GHOST_MAX_BYTES,
  GHOST_MIME,
  GHOST_UTI,
  GHOST_VERSION,
  ghostFileName,
  ghostFileText,
  parseGhostFile,
  type GhostFile,
} from '../ghost-file';
import { fitGhostToRoute } from '../ghost-fit';
import { haversine, makeProjection } from '../geo';
import { buildRouteFromRecording, computeRunProfile } from '../route-builder';
import { toEvents } from '../sim/events';
import { makeRoute, twoHills, type SimRoutePoint } from '../sim/routes';
import { simulateRun } from '../sim/trace';
import type { RoutePoint, SessionEvent } from '../types';

const T0 = Date.UTC(2025, 11, 15, 7, 0, 0); // Mon 15 Dec 2025, 7:00 UTC
const NOW = T0 + 30 * 86_400_000;
const DAY = 86_400_000;
const SAM = (d: number, g: number) => 3.2 + 0.2 * Math.sin(d / 90) - 5 * Math.max(0, g);

// Sam's route (his recording of a 3 km hill loop), then his run on it a week later
const LOOP = makeRoute('loop', { length: 3000, elevation: twoHills(3000) });
const samRoute = buildRouteFromRecording(toEvents(simulateRun(LOOP, { speed: () => 2.9, startMs: T0 - 7 * DAY, noiseM: 3, seed: 11 }).fixes));
const samEvents = toEvents(simulateRun(LOOP, { speed: SAM, startMs: T0, noiseM: 3, seed: 12 }).fixes);
const samFit = fitGhostToRoute(samRoute, samEvents, { autoPause: false });
if (!samFit.fits) throw new Error('Sam’s run should fit his own route');

/** A file as Sam's phone writes it. */
const BASE: Omit<GhostFile, 'version'> = {
  sender: 'Sam',
  run: { id: 'mh2k9x1a-03fz9qk', startedAt: T0, finishSec: samFit.finishSec, autoPause: false, simulated: false, events: samEvents },
  route: { name: 'Riverside Loop', geometry: samRoute.geometry, climbs: samRoute.climbs },
};
const TEXT = ghostFileText(BASE);
/** The file as a plain object (JSON.parse never runs a __proto__ setter), changed by `edit`, back to text. */
function edited(edit: (file: any) => void): string {
  const file = JSON.parse(TEXT);
  edit(file);
  return JSON.stringify(file);
}
const parse = (text: string) => parseGhostFile(text, NOW);
const errorOf = (text: string) => {
  const p = parse(text);
  return p.ok ? 'ok' : p.error;
};
/** Index of Sam's first fix event. */
const firstFix = samEvents.findIndex((e) => e.type === 'fix');

describe('the ghost file', () => {
  it('has the fixed identifiers', () => {
    expect(GHOST_FORMAT).toBe('ghostpace.ghost');
    expect(GHOST_VERSION).toBe(1);
    expect(GHOST_MAX_BYTES).toBe(16 * 1024 * 1024);
    expect(GHOST_MIME).toBe('application/vnd.ghostpace.ghost+json');
    expect(GHOST_UTI).toBe('com.lexsclav.ghostpace.ghost');
  });

  it('round trip', () => {
    expect(samRoute.climbs.length).toBeGreaterThan(0);
    const p = parse(TEXT);
    if (!p.ok) throw new Error(p.error);
    expect(p.ghost).toEqual({ version: 1, ...BASE, route: { ...BASE.route, climbs: detectClimbs(samRoute.geometry.points) } });
    expect(p.recording.distance).toBeGreaterThan(2900);
    expect(p.recording.route).toBeNull();
    expect(p.ownFit?.finishSec).toBe(samFit.finishSec);
    expect(p.ownFit?.summary).toEqual(samFit.summary);
    // plain JSON, no pretty-printing
    expect(TEXT.startsWith('{"format":"ghostpace.ghost","version":1,')).toBe(true);
    expect(TEXT).not.toContain('\n');
  });

  it('only the listed fields are kept', () => {
    const extra = (json: string, at: string, fields: string) => {
      expect(json).toContain(at);
      return json.replace(at, `${at}${fields},`);
    };
    let text = TEXT.replace('{"format"', '{"__proto__":{"polluted":true},"note":"top secret","format"');
    text = extra(text, '"run":{', '"effort":7,"note":"felt slow","target":{"kind":"finishTime","seconds":1400},"__proto__":{"polluted":true}');
    text = extra(text, '"events":[{', '"__proto__":{"polluted":true},"note":"x"');
    text = extra(text, '"fix":{', '"note":"x","__proto__":{"polluted":true}');
    text = extra(text, '"route":{', '"id":"route-1","target":{"kind":"finishTime","seconds":1},"referenceRunId":"run-9","note":"x"');
    text = extra(text, '"geometry":{', '"note":"x"');
    text = extra(text, '"points":[{', '"note":"x"');
    text = extra(text, '"climbs":[{', '"note":"x"');
    const p = parse(text);
    if (!p.ok) throw new Error(p.error);
    const out = JSON.stringify(p.ghost);
    for (const word of ['note', 'effort', 'target', 'referenceRunId', 'route-1', 'polluted', '__proto__']) expect(out).not.toContain(word);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.getPrototypeOf(p.ghost)).toBe(Object.prototype);
    expect(Object.getPrototypeOf(p.ghost.run)).toBe(Object.prototype);
  });

  describe('validation, in order: the first failure decides the message', () => {
    it('1. size: empty is damaged; over 16 MiB is too large, counted in UTF-8 bytes', () => {
      expect(errorOf('')).toBe('damaged');
      expect(errorOf('x'.repeat(GHOST_MAX_BYTES + 1))).toBe('tooLarge');
      // 2 bytes each in UTF-8: over the limit in bytes though under it in characters
      expect(errorOf('é'.repeat(GHOST_MAX_BYTES / 2 + 1))).toBe('tooLarge');
    });

    it('2. not JSON, a JSON array, or the wrong format is not a ghost', () => {
      expect(errorOf('this is not json')).toBe('notGhost');
      expect(errorOf('[{"format":"ghostpace.ghost","version":1}]')).toBe('notGhost');
      expect(errorOf('null')).toBe('notGhost');
      expect(errorOf('42')).toBe('notGhost');
      expect(errorOf(edited((f) => (f.format = 'ghostpace.backup')))).toBe('notGhost');
      expect(errorOf(edited((f) => delete f.format))).toBe('notGhost');
    });

    it('3. a later version is newer; a version that is not an integer is damaged', () => {
      expect(errorOf(edited((f) => (f.version = 2)))).toBe('newer');
      expect(errorOf(edited((f) => (f.version = 2) && delete f.run))).toBe('newer');
      expect(errorOf(edited((f) => (f.version = '1')))).toBe('damaged');
      expect(errorOf(edited((f) => (f.version = 1.5)))).toBe('damaged');
      expect(errorOf(edited((f) => delete f.version))).toBe('damaged');
    });

    it('4. shape and types', () => {
      expect(errorOf(edited((f) => (f.run.events[firstFix].fix.hAcc = '5')))).toBe('damaged');
      expect(errorOf(edited((f) => (f.run.events[firstFix].fix.lat = 999)))).toBe('damaged');
      expect(errorOf(edited((f) => (f.run.events[firstFix].fix.lon = -181)))).toBe('damaged');
      expect(errorOf(edited((f) => (f.run.events[firstFix].fix.lat = 'NaN')))).toBe('damaged');
      expect(errorOf(edited((f) => (f.run.events[firstFix].fix.alt = 20_000)))).toBe('damaged');
      expect(errorOf(edited((f) => (f.run.events[firstFix].fix.speed = 'fast')))).toBe('damaged');
      expect(errorOf(edited((f) => (f.run.events[firstFix].type = 'teleport')))).toBe('damaged');
      expect(errorOf(edited((f) => (f.run.autoPause = 'no')))).toBe('damaged');
      expect(errorOf(edited((f) => (f.run.simulated = 0)))).toBe('damaged');
      expect(errorOf(edited((f) => (f.run.id = '../../etc/passwd')))).toBe('damaged');
      expect(errorOf(edited((f) => (f.run.id = 'x'.repeat(65))))).toBe('damaged');
      expect(errorOf(edited((f) => (f.sender = 7)))).toBe('damaged');
      expect(errorOf(edited((f) => (f.route = 'Riverside Loop')))).toBe('damaged');
      // times between 2020-01-01 and now + 1 day
      expect(errorOf(edited((f) => (f.run.events[firstFix].fix.t = Date.UTC(2019, 11, 31))))).toBe('damaged');
      expect(parseGhostFile(TEXT, T0).ok).toBe(true);
      expect(parseGhostFile(TEXT, T0 - 2 * DAY).ok).toBe(false);
      // iOS reports an invalid altitude or coordinate with a negative accuracy, as the engine reads it
      expect(errorOf(edited((f) => (f.run.events[firstFix].fix.vAcc = -1)))).toBe('ok');
    });

    it('4. at most 100,000 events', () => {
      const events: SessionEvent[] = [{ type: 'start', t: T0 }];
      for (let i = 1; events.length < 100_000; i++) events.push({ type: i % 2 ? 'pause' : 'resume', t: T0 + i });
      events.push({ type: 'finish', t: T0 + 200_000 });
      expect(events).toHaveLength(100_001);
      expect(errorOf(edited((f) => (f.run.events = events)))).toBe('damaged');
      expect(errorOf(edited((f) => (f.run.events = [{ type: 'start', t: T0 }])))).toBe('damaged');
    });

    it('5. event order', () => {
      const swap = (f: any) => {
        const ev = f.run.events;
        [ev[firstFix + 3], ev[firstFix + 4]] = [ev[firstFix + 4], ev[firstFix + 3]];
      };
      expect(errorOf(edited(swap))).toBe('damaged');
      expect(errorOf(edited((f) => f.run.events.splice(firstFix + 10, 0, { type: 'start', t: f.run.events[firstFix + 10].fix.t })))).toBe('damaged');
      expect(errorOf(edited((f) => f.run.events.pop()))).toBe('damaged');
      expect(
        errorOf(
          edited((f) => {
            const t = f.run.events[firstFix + 10].fix.t;
            f.run.events.splice(firstFix + 10, 0, { type: 'pause', t }, { type: 'pause', t: t + 1 });
          }),
        ),
      ).toBe('damaged');
      expect(errorOf(edited((f) => f.run.events.splice(firstFix + 10, 0, { type: 'resume', t: f.run.events[firstFix + 10].fix.t })))).toBe('damaged');
      expect(errorOf(edited((f) => (f.run.startedAt += 1000)))).toBe('damaged');
      // a run over 48 h
      expect(errorOf(edited((f) => (f.run.events.at(-1).t = T0 + 49 * 3600_000)))).toBe('damaged');
      // a pause and resume in order are fine
      const paused = edited((f) => {
        const t = f.run.events[firstFix + 10].fix.t;
        f.run.events.splice(firstFix + 10, 0, { type: 'pause', t }, { type: 'resume', t: t + 500 });
      });
      expect(errorOf(paused)).toBe('ok');
    });

    it('6. a forged auto-pause with standing fixes is not a plausible run', () => {
      const forged = edited((f) => {
        f.run.autoPause = true;
        for (const e of f.run.events) if (e.type === 'fix') e.fix.speed = 0;
      });
      expect(errorOf(forged)).toBe('damaged');
    });

    it('7. a route that disagrees with its points is dropped, not the ghost', () => {
      // d stretched: the route claims 1.5× the distance its points cover
      const stretched = edited((f) => {
        for (const p of f.route.geometry.points) p.d *= 1.5;
        f.route.geometry.length *= 1.5;
      });
      // d shrunk: a step can't be shorter along the route than across it
      const shrunk = edited((f) => {
        for (const p of f.route.geometry.points) p.d *= 0.5;
        f.route.geometry.length *= 0.5;
      });
      const unordered = edited((f) => (f.route.geometry.points[5].d = f.route.geometry.points[4].d));
      const broken = edited((f) => (f.route.geometry.points = 'none'));
      for (const text of [stretched, shrunk, unordered, broken]) {
        const p = parse(text);
        if (!p.ok) throw new Error(p.error);
        expect(p.ghost.route).toBeNull();
        expect(p.ownFit).toBeNull();
        expect(p.ghost.run.events).toEqual(samEvents);
      }
    });

    it('8. a finish 6 s from finishSec is damaged; within 5 s is fine', () => {
      expect(errorOf(edited((f) => (f.run.finishSec += 6)))).toBe('damaged');
      expect(errorOf(edited((f) => (f.run.finishSec -= 6)))).toBe('damaged');
      expect(errorOf(edited((f) => (f.run.finishSec += 4)))).toBe('ok');
    });

    it('8. with no route, the finish is the whole run time', () => {
      const p = parse(TEXT);
      if (!p.ok) throw new Error(p.error);
      const runSec = p.recording.runSec;
      expect(errorOf(edited((f) => ((f.route = null), (f.run.finishSec = runSec))))).toBe('ok');
      expect(errorOf(edited((f) => (delete f.route, (f.run.finishSec = runSec))))).toBe('ok');
      expect(errorOf(edited((f) => ((f.route = null), (f.run.finishSec = runSec + 6))))).toBe('damaged');
    });

    it('a run that doesn’t fit its own route keeps the ghost and drops the route', () => {
      // a 1 km warm-up before the start: his phone counted the route as completed, but it doesn't fit
      const p0 = makeProjection(LOOP[0]);
      const start = p0.toXY(LOOP[0]);
      const warmUp: SimRoutePoint[] = [];
      for (let y = -1000; y < 0; y += 2) warmUp.push({ ...p0.toLatLon(start.x, start.y + y), ele: 30 });
      const events = toEvents(simulateRun([...warmUp, ...LOOP], { speed: SAM, startMs: T0, noiseM: 3, seed: 13 }).fixes);
      const onHisPhone = computeRunProfile(samRoute.geometry, samRoute.climbs, samRoute.profile, events).route!;
      expect(onHisPhone.completed).toBe(true);
      const text = ghostFileText({ ...BASE, run: { ...BASE.run, events, finishSec: onHisPhone.finishSec! } });
      const p = parse(text);
      if (!p.ok) throw new Error(p.error);
      expect(p.ghost.route).toBeNull();
      expect(p.ownFit).toBeNull();
      expect(p.recording.distance).toBeGreaterThan(3900);
    });
  });

  it('a file that would keep the matcher searching its whole route opens quickly, without the route', () => {
    // 50,000 route points, and after a 40 h pause 10,000 fixes 10 ms apart that never rejoin it: each fix
    // would search the whole route, twice
    const points: RoutePoint[] = [];
    for (let i = 0; i < 50_000; i++) {
      const p = { lat: 10 + (i * 5) / 111_195, lon: 20, ele: null, d: 0 };
      p.d = i === 0 ? 0 : points[i - 1].d + haversine(points[i - 1], p);
      points.push(p);
    }
    const fix = (t: number, north: number, east: number) => ({
      type: 'fix' as const,
      fix: { t, lat: 10 + north / 111_195, lon: 20 + east / 109_500, hAcc: 5, alt: null, vAcc: null, speed: null, course: null },
    });
    const events: SessionEvent[] = [{ type: 'start', t: T0 }];
    for (let i = 1; i <= 60; i++) events.push(fix(T0 + 1000 * i, 3.3 * i, 0));
    const resume = T0 + 40 * 3600_000;
    events.push({ type: 'pause', t: T0 + 60_500 }, { type: 'resume', t: resume });
    for (let i = 1; i <= 10_000; i++) events.push(fix(resume + 10 * i, 200, 500));
    events.push({ type: 'finish', t: resume + 10 * 10_001 });
    const route = { name: 'Everywhere', geometry: { points, length: points.at(-1)!.d, isLoop: false, elevationReliable: false }, climbs: [] };
    const p = parse(ghostFileText({ ...BASE, run: { ...BASE.run, events, finishSec: 1 }, route }));
    if (!p.ok) throw new Error(p.error);
    expect(p.ghost.route).toBeNull();
    expect(p.ownFit).toBeNull();
  });

  it('names are cleaned', () => {
    const long = `‮${'S​a⁦m'.repeat(2500)}`;
    expect(long.length).toBeGreaterThan(10_000);
    const p = parse(edited((f) => ((f.sender = long), (f.route.name = '‮riverside​ loop\u0000'))));
    if (!p.ok) throw new Error(p.error);
    expect(Array.from(p.ghost.sender).length).toBeLessThanOrEqual(20);
    expect(p.ghost.sender).toMatch(/^(Sam)+S?a?$/);
    expect(p.ghost.route!.name).toBe('riverside loop');
    const empty = parse(edited((f) => ((f.sender = ' ​ '), (f.route.name = ''))));
    if (!empty.ok) throw new Error(empty.error);
    expect(empty.ghost.sender).toBe('Friend');
    expect(empty.ghost.route!.name).toBe('Untitled route');
  });

  describe('ghostFileName', () => {
    const t = Date.UTC(2025, 11, 15, 12, 0, 0);
    it('names the route, or the distance and date', () => {
      expect(ghostFileName('Sam', 'Riverside Loop', 5140, t)).toBe('Sam’s ghost – Riverside Loop.ghostpace');
      expect(ghostFileName('Sam', null, 5020, t)).toBe('Sam’s ghost – 5.02 km, 15 Dec.ghostpace');
      expect(ghostFileName('Sam', null, 850, t)).toBe('Sam’s ghost – 850 m, 15 Dec.ghostpace');
    });

    it('turns characters files can’t hold into spaces, and stays within 120 characters', () => {
      expect(ghostFileName('Sam/Lee', 'A:B*C?"D<E>F|G\\H\u0007I', 5140, t)).toBe('Sam Lee’s ghost – A B C D E F G H I.ghostpace');
      const long = ghostFileName('x'.repeat(300), 'y'.repeat(300), 5140, t);
      expect(Array.from(long).length).toBeLessThanOrEqual(120);
      expect(long.endsWith('.ghostpace')).toBe(true);
      expect(ghostFileName('', null, 5020, t)).toBe('Friend’s ghost – 5.02 km, 15 Dec.ghostpace');
    });
  });
});
