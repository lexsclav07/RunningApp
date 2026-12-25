/** @jest-environment node */
/// <reference types="node" />
/**
 * The Anywhere race (session mode 'distance'): Sam's run, replayed from its raw events into run time vs
 * distance, raced by distance on other streets. Checked against the simulator's truth, for exact
 * recovery, and for each run's own auto-pause flag.
 */
import { describe, expect, it } from '@jest/globals';

import { DistanceTrack } from '../distance-race';
import { cumulativeDistances, makeProjection } from '../geo';
import { fitGhostToRoute } from '../ghost-fit';
import { finishTime, timeAt } from '../profile';
import { raceResult } from '../race';
import { anywhereReference, buildRouteFromRecording, computeDistanceProfile } from '../route-builder';
import { RunSession } from '../session';
import { toEvents } from '../sim/events';
import { makeRoute, type SimRoutePoint } from '../sim/routes';
import { simulateRun, type SimulatedRun } from '../sim/trace';
import type { GpsFix, SessionConfig, SessionEvent } from '../types';

const T0 = Date.UTC(2026, 11, 1, 7, 0, 0);
const DAY = 86_400_000;
const pathLength = (pts: SimRoutePoint[]) => cumulativeDistances(pts).at(-1)!;
/** Seconds after the first fix at which the simulated runner reaches true path distance d. */
function reachSec(s: SimulatedRun, d: number): number {
  let lo = 0;
  let hi = 48 * 3600;
  for (let k = 0; k < 60; k++) {
    const mid = (lo + hi) / 2;
    if (s.truthAtSec(mid) < d) lo = mid;
    else hi = mid;
  }
  return hi;
}
const timeOf = (e: SessionEvent) => (e.type === 'fix' ? e.fix.t : e.t);

/** Plays events through a session as the controller does: each applied, with 1 Hz ticks between them. */
function live(config: SessionConfig, events: readonly SessionEvent[]): RunSession {
  const s = new RunSession(config);
  let lastTick = -Infinity;
  for (const e of events) {
    const t = timeOf(e);
    while (lastTick !== -Infinity && lastTick + 1000 < t) {
      lastTick += 1000;
      s.tick(lastTick);
    }
    s.apply(e);
    lastTick = t;
    s.tick(t);
  }
  return s;
}

/** Each reading of the race as it happened: (progress, advantage), one per fix before the crossing. */
function readings(config: SessionConfig, events: readonly SessionEvent[]): { d: number; advantage: number }[] {
  const s = new RunSession(config);
  const out: { d: number; advantage: number }[] = [];
  for (const e of events) {
    s.apply(e);
    if (e.type !== 'fix') continue;
    const r = s.tick(e.fix.t).route!;
    if (r.baseline && r.finishedSec === null && (out.length === 0 || r.progress > out[out.length - 1].d)) {
      out.push({ d: r.progress, advantage: r.baseline.advantage });
    }
  }
  return out;
}
/** How much the gap changed from the last reading before `from` m to the first after `to` m. */
function changeAcross(rs: { d: number; advantage: number }[], from: number, to: number): number {
  const before = rs.filter((r) => r.d < from).at(-1)!;
  const after = rs.find((r) => r.d > to)!;
  return after.advantage - before.advantage;
}
/** The largest change in the gap between consecutive readings, within [from, to] m. */
function largestStep(rs: { d: number; advantage: number }[], from = -Infinity, to = Infinity): number {
  let worst = 0;
  for (let i = 1; i < rs.length; i++) {
    if (rs[i].d < from || rs[i - 1].d > to) continue;
    worst = Math.max(worst, Math.abs(rs[i].advantage - rs[i - 1].advantage));
  }
  return worst;
}

// Sam: a 5 km loop, fast start, slow finish, one 45 s stop at a crossing, with auto-pause on
const samPath = makeRoute('loop', { length: 5000 });
const samSim = simulateRun(samPath, { speed: (d) => (d < 2500 ? 3.4 : 3.0), startMs: T0, seed: 7, noiseM: 3, stops: [{ atSec: 600, durationSec: 45 }] });
const samEvents = toEvents(samSim.fixes);
const sam = computeDistanceProfile(samEvents, { autoPause: true })!;
const samL = sam.d.at(-1)!;
const samT = finishTime(sam);
// you: 6 km of hairpins 30 km away, at an even pace
const youPath = makeRoute('hairpin', { length: 6000, origin: { lat: 51.75, lon: -0.13 } });
const youRun = (seed: number) => simulateRun(youPath, { speed: () => 3.2, startMs: T0 + 3 * DAY, seed, noiseM: 3 });

describe('the Anywhere race', () => {
  it('Sam: a 5 km loop with a 45 s stop and auto-pause on, identical on every replay', () => {
    const truthL = pathLength(samPath);
    expect(computeDistanceProfile(samEvents, { autoPause: true })).toEqual(sam);
    expect(Math.abs(samL - truthL) / truthL).toBeLessThan(0.02);
    // auto-pause leaves the stop out, but for the second or two before it notices
    expect(Math.abs(samT - (reachSec(samSim, truthL) - 45))).toBeLessThan(10);
  });

  it('replayed without his auto-pause flag, Sam is about 40 s slower: the flag travels with the run', () => {
    const without = computeDistanceProfile(samEvents, { autoPause: false })!;
    expect(finishTime(without) - samT).toBeGreaterThan(30);
  });

  it('you, on hairpins 30 km away: the race ends at Sam’s distance, close to the truth', () => {
    const you = youRun(8);
    const s = live({ mode: 'distance', reference: sam }, toEvents(you.fixes));
    const sum = s.summary();
    const r = sum.route!;
    expect(r.completed).toBe(true);
    // your true time to Sam's measured distance
    expect(Math.abs(r.finishSec! - reachSec(you, samL))).toBeLessThan(10);
    const result = raceResult({ mode: 'distance', summary: sum })!;
    expect(result.against).toBe('reference');
    expect(result.marginSec).toBeCloseTo(samT - r.finishSec!, 6);
    // your run went on to 6 km
    expect(sum.distance).toBeGreaterThan(5900);
    expect(s.trail('baseline')!.points.length).toBeGreaterThan(10);
  });

  it('the live gap tracks the truth within 6 s', () => {
    const you = youRun(9);
    const events = toEvents(you.fixes);
    const s = new RunSession({ mode: 'distance', reference: sam });
    const start = timeOf(events[0]);
    let worst = 0;
    let n = 0;
    for (const e of events) {
      s.apply(e);
      if (e.type !== 'fix') continue;
      const snap = s.tick(e.fix.t);
      const r = snap.route!;
      if (!r.baseline || r.finishedSec !== null || !r.reliable) continue;
      const sec = (e.fix.t - start) / 1000;
      const x = you.truthAtSec(sec);
      if (x >= pathLength(samPath) - 1) continue;
      // Sam's true time at your true distance, his stop left out once he's past it
      const raw = reachSec(samSim, x);
      worst = Math.max(worst, Math.abs(r.baseline.advantage - ((raw > 600 ? raw - 45 : raw) - sec)));
      // and exactly Sam's measured time at your measured distance
      expect(r.baseline.advantage).toBeCloseTo(timeAt(sam, r.progress) - snap.runSec, 6);
      n++;
    }
    expect(n).toBeGreaterThan(1000);
    expect(worst).toBeLessThan(6);
  });

  it('a crash after event 1200, with a 60 s pause and auto-pause on, recovers to the same summary and trail', () => {
    const you = youRun(10);
    const pauseFrom = T0 + 3 * DAY + 900_000;
    const events = toEvents(you.fixes, { pauses: [{ fromMs: pauseFrom, toMs: pauseFrom + 60_000 }] });
    const config: SessionConfig = { mode: 'distance', reference: sam, autoPause: true, checkpointInterval: 500 };
    const whole = live(config, events);
    const cut = 1200;
    const recovered = RunSession.replay(config, events.slice(0, cut));
    for (const e of events.slice(cut)) {
      recovered.apply(e);
      recovered.tick(timeOf(e));
    }
    expect(JSON.stringify(recovered.summary())).toBe(JSON.stringify(whole.summary()));
    expect(recovered.trail('baseline')).toEqual(whole.trail('baseline'));
    expect(JSON.stringify(recovered.snapshot())).toBe(JSON.stringify(whole.snapshot()));
    expect(whole.summary().route!.completed).toBe(true);
  });

  it('you stop 3 km into Sam’s 5 km: not finished, and no result', () => {
    const short = makeRoute('straight', { length: 3000, origin: { lat: 51.75, lon: -0.13 } });
    const sum = RunSession.replay(
      { mode: 'distance', reference: sam },
      toEvents(simulateRun(short, { speed: () => 3.2, startMs: T0 + 3 * DAY, seed: 11, noiseM: 3 }).fixes),
    ).summary();
    expect(sum.route!.completed).toBe(false);
    expect(sum.route!.finishSec).toBeNull();
    expect(raceResult({ mode: 'distance', summary: sum })).toBeNull();
    expect(sum.route!.profile.d.at(-1)!).toBeGreaterThan(2900);
  });

  it('the same events as a recording and as a distance race are identical apart from route', () => {
    const events = toEvents(youRun(12).fixes);
    const recording = RunSession.replay({ mode: 'record' }, events).summary();
    const race = RunSession.replay({ mode: 'distance', reference: sam }, events).summary();
    expect({ ...race, route: null }).toEqual({ ...recording, route: null });
    expect(recording.kmSplits).toEqual(race.kmSplits);
    expect(recording.bestEfforts).toEqual(race.bestEfforts);
  });

  it('DistanceTrack keeps a stop as a stop, and standing before Finish doesn’t count', () => {
    const track = new DistanceTrack();
    expect(track.profile()).toBeNull();
    // standing at the start while the clock runs: the origin stays (0, 0)
    track.push(0, 0);
    track.push(0, 5);
    track.push(3, 6);
    track.push(6, 7);
    // a stop at 6 m from 7 s to 40 s: the point moves to the last time there
    track.push(6, 20);
    track.push(6, 40);
    track.push(9, 41);
    // the last distance keeps the first time it was reached
    track.push(12, 42);
    track.push(12, 50);
    track.push(12, 90);
    expect(track.profile()).toEqual({ d: [0, 3, 6, 9, 12], t: [0, 6, 40, 41, 42] });
  });

  it('the finish is interpolated between the two fixes around Sam’s distance', () => {
    // ideal fixes every second, 4 m apart, due north: the 1002 m crossing falls halfway between 250 s and 251 s
    const p = makeProjection({ lat: 51.75, lon: -0.13 });
    const fix = (sec: number): GpsFix => ({ t: T0 + sec * 1000, ...p.toLatLon(0, 4 * sec), hAcc: 5, alt: null, vAcc: null, speed: 4, course: 0 });
    const fixes = Array.from({ length: 301 }, (_, i) => fix(i));
    const s = RunSession.replay({ mode: 'distance', reference: { d: [0, 1002], t: [0, 300] } }, toEvents(fixes));
    const r = s.summary().route!;
    expect(r.finishSec).toBeCloseTo(250.5, 2);
    expect(r.baselineFinalAdvantage).toBeCloseTo(300 - 250.5, 2);
    expect(r.profile.d.at(-1)).toBe(1002);
  });

  it('after the crossing the race freezes and the run records on', () => {
    const you = youRun(13);
    const events = toEvents(you.fixes);
    const s = new RunSession({ mode: 'distance', reference: sam });
    let crossed: { runSec: number; distance: number; advantage: number; finishedSec: number } | null = null;
    for (const e of events) {
      s.apply(e);
      if (e.type !== 'fix') continue;
      const snap = s.tick(e.fix.t);
      const r = snap.route!;
      if (r.finishedSec === null) continue;
      if (!crossed) {
        crossed = { runSec: snap.runSec, distance: snap.distance, advantage: r.baseline!.advantage, finishedSec: r.finishedSec };
        continue;
      }
      expect(r.finishedSec).toBe(crossed.finishedSec);
      expect(r.baseline!.advantage).toBe(crossed.advantage);
      expect(r.progress).toBe(samL);
      expect(r.remaining).toBe(0);
      expect(r.nextCheckpoint).toBeNull();
    }
    expect(crossed).not.toBeNull();
    const end = s.snapshot();
    expect(end.distance - crossed!.distance).toBeGreaterThan(800);
    expect(end.runSec - crossed!.runSec).toBeGreaterThan(250);
    expect(s.summary().distance).toBe(end.distance);
    expect(s.summary().route!.finishSec).toBe(crossed!.finishedSec);
  });

  it('anywhereReference uses the stored route fit and ignores a cool-down', () => {
    const loop = makeRoute('loop', { length: 3000 });
    const route = buildRouteFromRecording(toEvents(simulateRun(loop, { speed: () => 2.8, startMs: T0, noiseM: 3, seed: 21 }).fixes));
    // Sam runs the loop, then walks 500 m home
    const p = makeProjection(loop[0]);
    const end = p.toXY(loop[loop.length - 1]);
    const home: SimRoutePoint[] = [];
    for (let y = 2; y <= 500; y += 2) home.push({ ...p.toLatLon(end.x, end.y - y), ele: null });
    const events = toEvents(simulateRun([...loop, ...home], { speed: (d) => (d < 3000 ? 3.2 : 1.4), startMs: T0 + DAY, noiseM: 3, seed: 22 }).fixes);
    const fit = fitGhostToRoute(route, events, { autoPause: false });
    if (!fit.fits) throw new Error(fit.reason);
    const reference = anywhereReference({ summary: fit.summary, events, autoPause: false })!;
    expect(reference.d.at(-1)).toBe(route.geometry.length);
    expect(finishTime(reference)).toBe(fit.finishSec);
    // with no fitted route it is his whole run, walk home included
    const recording = RunSession.replay({ mode: 'record' }, events).summary();
    const whole = anywhereReference({ summary: recording, events, autoPause: false })!;
    expect(whole).toEqual(computeDistanceProfile(events));
    expect(whole.d.at(-1)!).toBeGreaterThan(3400);
    expect(anywhereReference({ summary: null, events, autoPause: false })).toEqual(whole);
  });

  describe('each run’s own auto-pause flag drives its own clock', () => {
    // Sam and you on different streets at about the same pace; you go under a bridge for 60 s
    const samStreet = makeRoute('straight', { length: 3000 });
    const yourStreet = makeRoute('loop', { length: 3600, origin: { lat: 51.75, lon: -0.13 } });
    const yourGap = { fromSec: 600, toSec: 660 };

    it('Sam stopped at a light with auto-pause on, you run with it off: the gap doesn’t jump at his stop', () => {
      const samStop = simulateRun(samStreet, { speed: () => 3.2, startMs: T0, seed: 31, noiseM: 3, stops: [{ atSec: 400, durationSec: 60 }] });
      const stopD = samStop.truthAtSec(400);
      const samProfile = computeDistanceProfile(toEvents(samStop.fixes), { autoPause: true })!;
      const you = toEvents(simulateRun(yourStreet, { speed: () => 3.1, startMs: T0 + DAY, seed: 32, noiseM: 3, gaps: [yourGap] }).fixes);
      const config: SessionConfig = { mode: 'distance', reference: samProfile, autoPause: false };
      const rs = readings(config, you);
      expect(largestStep(rs, stopD - 100, stopD + 100)).toBeLessThan(5);
      expect(Math.abs(changeAcross(rs, stopD - 20, stopD + 20))).toBeLessThan(5);
      // the bridge, and everywhere else
      expect(largestStep(rs)).toBeLessThan(5);
      // your clock has no auto-pause
      expect(RunSession.replay(config, you).summary().autoPausedSec).toBeUndefined();
      // replayed without Sam's flag, his stop would be in his time: the gap would jump by about a minute there
      const withoutHisFlag = computeDistanceProfile(toEvents(samStop.fixes), { autoPause: false })!;
      expect(changeAcross(readings({ ...config, reference: withoutHisFlag }, you), stopD - 20, stopD + 20)).toBeGreaterThan(50);
    });

    it('the other way round: you stop with auto-pause on, Sam ran with it off: the gap doesn’t jump at your stop', () => {
      const samProfile = computeDistanceProfile(toEvents(simulateRun(samStreet, { speed: () => 3.2, startMs: T0, seed: 33, noiseM: 3 }).fixes), {
        autoPause: false,
      })!;
      const yours = simulateRun(yourStreet, { speed: () => 3.1, startMs: T0 + DAY, seed: 34, noiseM: 3, gaps: [yourGap], stops: [{ atSec: 300, durationSec: 60 }] });
      const stopD = yours.truthAtSec(300);
      const you = toEvents(yours.fixes);
      const config: SessionConfig = { mode: 'distance', reference: samProfile, autoPause: true };
      const rs = readings(config, you);
      expect(largestStep(rs, stopD - 100, stopD + 100)).toBeLessThan(5);
      expect(Math.abs(changeAcross(rs, stopD - 20, stopD + 20))).toBeLessThan(5);
      expect(largestStep(rs)).toBeLessThan(5);
      expect(RunSession.replay(config, you).summary().autoPausedSec).toBeGreaterThan(50);
    });
  });
});

